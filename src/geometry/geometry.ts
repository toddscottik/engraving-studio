import paper from 'paper'
import { getStroke } from 'perfect-freehand'
import type { Font } from 'opentype.js'

paper.setup(new paper.Size(1, 1))
paper.settings.insertItems = false

export type Point = { x: number; y: number }
export type Sector = { inner: number; outer: number; angle: number; sweep: number }
type Base = Point & { id: string; rotation: number; color: string }
export const fontNames = [
  'Inter',
  'Roboto Slab',
  'Oswald',
  'Caveat',
  'Playfair Display',
  'Russo One',
  'Pacifico',
  'Roboto Mono',
] as const
export type FontName = (typeof fontNames)[number]
export type CustomFont = { id: string; name: string; glyphs: ReturnType<typeof outlineRun> }
export type Caption = Base & {
  type: 'text'
  text: string
  size: number
  font: FontName | CustomFont
  spacing: number
  curved: boolean
  direction: 'up' | 'down'
  radius: number
}
export type Transform =
  (Point & { scale?: number }) | Pick<Base, 'rotation'> | Pick<Caption, 'curved' | 'direction' | 'radius'>
export type Drawing = Base & { type: 'drawing'; lines: Point[][]; pen: number; scale: number; name: string }
export type Artwork = Base & { type: 'svg'; paths: string[]; sourceSvg?: string; name: string; scale: number }
export type Layer = Caption | Drawing | Artwork
export type Fonts = Partial<Record<FontName, Font[]>>
export type Calibration = { fittedCenterPx: number[]; estimatedMmPerPixel: number }

// The box already includes the starting scale. Keep the opposite corner fixed
// in item coordinates even when the layer is rotated or its origin is off-center.
export function resizeGraphic(layer: Drawing | Artwork, box: paper.Rectangle, corner: number, delta: Point) {
  const horizontal = corner % 2 === 0 ? -1 : 1
  const vertical = corner < 2 ? -1 : 1
  const anchor = new paper.Point(
    horizontal < 0 ? box.right : box.left,
    vertical < 0 ? box.bottom : box.top,
  ).rotate(layer.rotation, new paper.Point(0, 0))
  const diagonal = new paper.Point(horizontal * box.width, vertical * box.height).rotate(
    layer.rotation,
    new paper.Point(0, 0),
  )
  const growth = (delta.x * diagonal.x + delta.y * diagonal.y) / (diagonal.dot(diagonal) || 1)
  const scale = Math.min(100, Math.max(0.01, layer.scale * (1 + growth)))
  const shift = 1 - scale / layer.scale
  return { scale, x: layer.x + shift * anchor.x, y: layer.y + shift * anchor.y }
}

export function toItem([x, y]: number[], calibration: Calibration): Point {
  const [cx, cy] = calibration.fittedCenterPx
  return { x: (x - cx) * calibration.estimatedMmPerPixel, y: (y - cy) * calibration.estimatedMmPerPixel }
}

export function toPhoto({ x, y }: Point, calibration: Calibration) {
  const [cx, cy] = calibration.fittedCenterPx
  return [x / calibration.estimatedMmPerPixel + cx, y / calibration.estimatedMmPerPixel + cy]
}

export function polar(radius: number, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180
  return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) }
}

export function sectorPath({ inner, outer, angle, sweep }: Sector) {
  const start = angle - sweep / 2
  const end = angle + sweep / 2
  // Short arcs keep the cubic approximation close to a circle in physical units.
  const count = Math.ceil(sweep / 30)
  let path = new paper.Path()
  function arc(radius: number, from: number, to: number) {
    const step = (to - from) / count
    path.add(new paper.Point(polar(radius, from)))
    for (let i = 0; i < count; i++) {
      path.arcTo(
        new paper.Point(polar(radius, from + (i + 0.5) * step)),
        new paper.Point(polar(radius, from + (i + 1) * step)),
      )
    }
  }
  arc(outer, start, end)
  if (sweep === 360) {
    // Two closed contours avoid an artificial radial edge during insetting.
    path.closePath()
    const outside = path
    path = new paper.Path()
    arc(inner, end, start)
    path.closePath()
    return new paper.CompoundPath({ children: [outside, path] })
  }
  arc(inner, end, start)
  path.closePath()
  return path
}

export function penPath(line: Point[], width: number) {
  if (!line.length) return ''
  const polygon = getStroke(
    line.map((p) => [p.x, p.y]),
    {
      size: width,
      thinning: 0,
      streamline: 0.25,
      smoothing: 0.5,
      last: true,
    },
  )
  return 'M' + polygon.map((p) => p.join(' ')).join('L') + 'Z'
}

// The signed bend crosses straight at zero. Map the full 5–1000 mm range
// logarithmically so the guide responds even close to a flat baseline.
export function bendBy(layer: Caption, pixels: number): Pick<Caption, 'curved' | 'direction' | 'radius'> {
  const start = layer.curved
    ? (Math.log(1000 / layer.radius) + 0.15) * (layer.direction === 'up' ? 1 : -1)
    : 0
  const bend = start + pixels / 30
  if (Math.abs(bend) < 0.15) return { curved: false, radius: layer.radius, direction: layer.direction }
  const radius = Math.max(5, Math.round(10000 * Math.exp(0.15 - Math.abs(bend))) / 10)
  return { curved: true, radius, direction: bend > 0 ? 'up' : 'down' }
}

// Store only the outlines used by a custom-font caption, at a fixed em size.
// Resizing, bending and exporting then work on a computer without that font.
const em = 1000
export function outlineRun(text: string, fonts: Font[], size = em) {
  const letters = Array.from(text.normalize()).map((char) => {
    const font = fonts.find((f) => f.charToGlyphIndex(char))
    const face = font ?? fonts[0]
    const glyph = face.charToGlyph(char)
    const advance = ((glyph.advanceWidth ?? face.unitsPerEm) / face.unitsPerEm) * size
    return { face, glyph, advance, missing: !font }
  })
  return letters.map(({ face, glyph, advance, missing }, i) => {
    const next = letters[i + 1]
    const kerning =
      next?.face === face ? (face.getKerningValue(glyph, next.glyph) * size) / face.unitsPerEm : 0
    const data = glyph.getPath(-advance / 2, 0, size).toPathData(5)
    return { data, advance, kerning, missing }
  })
}

function captionGlyphs(layer: Caption, fonts: Fonts) {
  if (typeof layer.font !== 'string') return layer.font.glyphs
  const faces = fonts[layer.font]
  if (!faces) throw new Error('Missing lettering font: ' + layer.font)
  return outlineRun(layer.text, faces, layer.size)
}

function lettering(layer: Caption, fonts: Fonts) {
  const letters = captionGlyphs(layer, fonts)
  const chars = Array.from(layer.text.normalize())
  const scale = typeof layer.font === 'string' ? 1 : layer.size / em
  const missing = new Set(chars.filter((_, i) => letters[i].missing))
  const widths = letters.map(
    ({ advance, kerning }, i) => (advance + kerning) * scale + (i === letters.length - 1 ? 0 : layer.spacing),
  )
  const length = widths.reduce((a, b) => a + b, 0)
  let cursor = -length / 2
  const shapes: paper.CompoundPath[] = []
  const glyphs: { index: number; char: string }[] = []
  let descent = 0
  letters.forEach(({ data, advance }, i) => {
    const center = cursor + (advance * scale) / 2
    cursor += widths[i]
    if (!data) return
    const path = new paper.CompoundPath(data)
    if (scale !== 1) path.scale(scale, new paper.Point(0, 0))
    descent = Math.max(descent, path.bounds.bottom)
    if (layer.curved) {
      const radians = center / layer.radius
      const sign = layer.direction === 'down' ? -1 : 1
      path.rotate((sign * radians * 180) / Math.PI, new paper.Point(0, 0))
      path.translate(
        new paper.Point(layer.radius * Math.sin(radians), sign * layer.radius * (1 - Math.cos(radians))),
      )
    } else {
      path.translate(new paper.Point(center, 0))
    }
    shapes.push(path)
    glyphs.push({ index: i, char: chars[i] ?? '' })
  })
  let error = ''
  if (missing.size) error = 'Unsupported characters: ' + [...missing].join(' ')
  else if (!shapes.length) error = 'Enter a caption.'
  else if (layer.curved && length > 2 * Math.PI * layer.radius) error = 'Text exceeds one turn.'
  return { shapes, glyphs, error, baseline: { length, descent } }
}

function hasEngravingArea(shape: paper.CompoundPath) {
  if (shape.bounds.width <= 1e-6 || shape.bounds.height <= 1e-6) return false
  if (Math.abs(shape.area) > 1e-6) return true
  // Disjoint contours can have opposite signed areas. Resolve the nonzero fill
  // only in the ambiguous case, without changing the original paths for export.
  const fill = shape.unite(new paper.Path({ insert: false }), { insert: false })
  return (fill instanceof paper.Path || fill instanceof paper.CompoundPath) && Math.abs(fill.area) > 1e-6
}

export type AffectedLetter = { index: number; char: string; outside: string }
export type Measured = {
  layer: Layer
  paths: string[]
  outside: string[]
  bounds: paper.Rectangle | undefined
  localBounds: paper.Rectangle | undefined
  baseline: { length: number; descent: number } | undefined
  error: string
  valid: boolean
  affectedLetters?: AffectedLetter[]
}

export function measure(layer: Layer, area: paper.PathItem, fonts: Fonts): Measured {
  const origin = new paper.Point(0, 0)
  const {
    shapes,
    glyphs,
    error: layerError,
    baseline,
  } = (layer.type === 'text' ? lettering(layer, fonts) : undefined) ?? {
    baseline: undefined,
    glyphs: undefined,
    shapes:
      layer.type === 'drawing'
        ? layer.lines.map((line) => new paper.CompoundPath(penPath(line, layer.pen)))
        : layer.type === 'svg'
          ? layer.paths.map((path) => new paper.CompoundPath(path))
          : [],
    error: '',
  }
  let error = layerError
  const paths: string[] = []
  const outside: string[] = []
  const affectedLetters: AffectedLetter[] = []
  let bounds: paper.Rectangle | undefined
  let localBounds: paper.Rectangle | undefined
  let filled = false
  let glyphIndex = 0
  for (const shape of shapes) {
    if (layer.type !== 'text') shape.scale(layer.scale, origin)
    localBounds = localBounds ? localBounds.unite(shape.bounds) : shape.bounds.clone()
    shape.rotate(layer.rotation, origin)
    shape.translate(new paper.Point(layer.x, layer.y))
    bounds = bounds ? bounds.unite(shape.bounds) : shape.bounds.clone()
    paths.push(shape.pathData)
    filled ||= hasEngravingArea(shape)
    const overhang = shape.subtract(area, { insert: false })
    if (!overhang.isEmpty() && overhang.bounds.width > 0.00001 && overhang.bounds.height > 0.00001) {
      const outsidePath = overhang.pathData
      outside.push(outsidePath)
      const glyph = glyphs?.[glyphIndex]
      if (glyph) affectedLetters.push({ ...glyph, outside: outsidePath })
    }
    glyphIndex++
  }
  if (!error && !filled) error = 'Artwork has no filled engraving area.'
  return {
    layer,
    paths,
    outside,
    ...(layer.type === 'text' ? { affectedLetters } : {}),
    bounds,
    localBounds,
    baseline,
    error,
    valid: !error && !outside.length && !!bounds,
  }
}
