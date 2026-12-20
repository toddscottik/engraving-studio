import paper from 'paper'
import Clipper from 'clipper-lib'

export class ArtworkImportError extends Error {}

function reject(message: string): never {
  throw new ArtworkImportError(message)
}

function numeric(raw: string) {
  if (!raw.trim() || !Number.isFinite(Number(raw)))
    reject('Use numeric SVG coordinates and stroke widths without units.')
  return Number(raw)
}

function numbers(value: string) {
  return value
    .trim()
    .split(/[\s,]+/)
    .map(numeric)
}

function transform(value: string) {
  const matrix = new paper.Matrix()
  let rest = value.trim()
  while (rest) {
    const match = /^(\w+)\(([^()]*)\)[,\s]*/.exec(rest)
    if (!match) reject('Flatten the unsupported SVG transform.')
    const args = numbers(match[2])
    const [a, b, c, d, x, y] = args
    if (match[1] === 'matrix' && args.length === 6) matrix.append(new paper.Matrix(a, b, c, d, x, y))
    else if (match[1] === 'translate' && args.length <= 2) matrix.translate(new paper.Point(a, b ?? 0))
    else if (match[1] === 'scale' && args.length <= 2) matrix.scale(a, b ?? a)
    else if (match[1] === 'rotate' && [1, 3].includes(args.length))
      matrix.rotate(a, new paper.Point(b ?? 0, c ?? 0))
    else reject('Flatten the unsupported SVG transform ' + match[1] + '.')
    rest = rest.slice(match[0].length)
  }
  if (!matrix.isInvertible()) reject('Remove the collapsed SVG transform.')
  return matrix
}

const defaults = {
  fill: 'black',
  stroke: 'none',
  'fill-rule': 'nonzero',
  'stroke-width': '1',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
  'stroke-miterlimit': '4',
}
type Paint = typeof defaults
const attributes: Record<string, string[]> = {
  svg: ['width', 'height', 'viewBox', 'version', 'preserveAspectRatio'],
  g: [],
  path: ['d'],
  line: ['x1', 'y1', 'x2', 'y2'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  polyline: ['points'],
  polygon: ['points'],
}

function paintOf(node: Element, inherited: Paint) {
  const paint = { ...inherited }
  function apply(name: string, value: string) {
    if (!Object.hasOwn(defaults, name))
      reject('Unsupported SVG property “' + name + '”. Flatten it before import.')
    if (value !== 'inherit') paint[name as keyof Paint] = value.trim()
  }
  for (const attr of node.attributes) {
    if (
      ['id', 'transform', 'style', 'role', 'xmlns'].includes(attr.name) ||
      /^(xmlns:|aria-|data-)/.test(attr.name) ||
      attributes[node.localName].includes(attr.name)
    )
      continue
    apply(attr.name, attr.value)
  }
  for (const rule of (node.getAttribute('style') ?? '').split(';')) {
    if (!rule.trim()) continue
    const [name, value] = rule.split(':')
    if (!value) reject('Invalid SVG style.')
    apply(name.trim(), value.trim())
  }
  for (const color of [paint.fill, paint.stroke]) {
    if (
      (color !== 'none' && !CSS.supports('color', color)) ||
      !/^(?:[a-z]+|#[\da-f]{3}|#[\da-f]{6}|(?:rgb|hsl)\([\d.,%\s+-]+\))$/i.test(color) ||
      color.toLowerCase() === 'transparent'
    )
      reject('Convert gradients, transparent paints and references to solid colors.')
  }
  return paint
}

function contour(node: Element): paper.PathItem {
  const n = (name: string, fallback = 0) => numeric(node.getAttribute(name) ?? String(fallback))
  switch (node.localName) {
    case 'path': {
      const d = node.getAttribute('d') ?? ''
      if (!/^\s*[Mm][MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]+$/.test(d)) reject('Invalid SVG path data.')
      return new paper.CompoundPath(d)
    }
    case 'line':
      return new paper.Path.Line(new paper.Point(n('x1'), n('y1')), new paper.Point(n('x2'), n('y2')))
    case 'rect': {
      const w = n('width'),
        h = n('height'),
        rx = n('rx', n('ry')),
        ry = n('ry', rx)
      if (Math.min(w, h) <= 0 || Math.min(rx, ry) < 0) reject('Invalid rectangle size.')
      return new paper.Path.Rectangle(new paper.Rectangle(n('x'), n('y'), w, h), new paper.Size(rx, ry))
    }
    case 'circle':
    case 'ellipse': {
      const rx = node.localName === 'circle' ? n('r') : n('rx')
      const ry = node.localName === 'circle' ? rx : n('ry')
      if (Math.min(rx, ry) <= 0) reject('Invalid circle or ellipse size.')
      return new paper.Path.Ellipse(new paper.Rectangle(n('cx') - rx, n('cy') - ry, 2 * rx, 2 * ry))
    }
    default: {
      const coords = numbers(node.getAttribute('points') ?? '')
      if (coords.length < 4 || coords.length % 2) reject('Invalid SVG point list.')
      const path = new paper.Path()
      for (let i = 0; i < coords.length; i += 2) path.add(new paper.Point(coords[i], coords[i + 1]))
      path.closed = node.localName === 'polygon'
      return path
    }
  }
}

function parts(shape: paper.PathItem) {
  return shape instanceof paper.Path ? [shape] : (shape.children as paper.Path[])
}

// Work in a local integer frame so neither source units nor a distant origin
// determine the precision. Expand before transforms, including uneven scales.
export function expandStroke(shape: paper.PathItem, width: number, cap = 'butt', join = 'miter', limit = 4) {
  const end =
    cap === 'round'
      ? Clipper.EndType.etOpenRound
      : cap === 'square'
        ? Clipper.EndType.etOpenSquare
        : cap === 'butt'
          ? Clipper.EndType.etOpenButt
          : reject('Use round, square or butt stroke caps.')
  const corner =
    join === 'round'
      ? Clipper.JoinType.jtRound
      : join === 'miter'
        ? Clipper.JoinType.jtMiter
        : reject('Use round or miter stroke joins, or outline the strokes.')
  const { center, width: w, height: h } = shape.bounds
  const factor = 1e6 / Math.max(w, h, width)
  if (width * factor < 2 || limit < 2)
    reject('Outline this stroke before import. Its width or miter limit is too small.')
  const offset = new Clipper.ClipperOffset(limit, 40)
  for (const path of parts(shape)) {
    const flat = path.clone({ insert: false })
    flat.flatten(40 / factor)
    if (flat.segments.length < 2 || !flat.length) reject('Convert zero-length strokes to filled shapes.')
    offset.AddPath(
      flat.segments.map(({ point }) => ({
        X: Math.round((point.x - center.x) * factor),
        Y: Math.round((point.y - center.y) * factor),
      })),
      corner,
      path.closed ? Clipper.EndType.etClosedLine : end,
    )
  }
  const rings: Clipper.Paths = []
  offset.Execute(rings, (width * factor) / 2)
  if (!rings.length) reject('Could not outline the SVG stroke.')
  return new paper.CompoundPath({
    children: rings.map(
      (ring) =>
        new paper.Path({
          segments: ring.map((p) => [p.X / factor + center.x, p.Y / factor + center.y]),
          closed: true,
        }),
    ),
  })
}

function outline(node: Element, paint: Paint) {
  const shape = contour(node)
  const width = numeric(paint['stroke-width'])
  if (width < 0) reject('Stroke width cannot be negative.')
  const stroke =
    paint.stroke !== 'none' && width > 0
      ? expandStroke(
          shape,
          width,
          paint['stroke-linecap'],
          paint['stroke-linejoin'],
          numeric(paint['stroke-miterlimit']),
        )
      : null
  if (paint.fill === 'none' || node.localName === 'line') return stroke
  if (paint['fill-rule'] !== 'nonzero') reject('Convert even-odd fills to nonzero outlines.')
  for (const path of parts(shape)) if (!path.closed) path.closePath()
  if (parts(shape).every((p) => !p.area && p.segments.length <= 2)) return stroke
  return stroke ? shape.unite(stroke, { insert: false }) : shape
}

// Only path coordinates leave the importer. Never mount uploaded SVG in the page.
export function readArtwork(source: string) {
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source))
    reject('Remove the SVG document type, entities or external styles.')
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  if (doc.documentElement.localName !== 'svg' || doc.querySelector('parsererror'))
    reject('Choose a valid SVG file.')
  const shapes: paper.PathItem[] = []
  function visit(node: Element, inherited: Paint, parent: paper.Matrix) {
    const tag = node.localName
    if (tag === 'title' || tag === 'desc') return
    if (!Object.hasOwn(attributes, tag) || (tag === 'svg' && node !== doc.documentElement))
      reject('Unsupported SVG element <' + tag + '>. Convert it to paths before import.')
    const paint = paintOf(node, inherited)
    const matrix = parent.clone().append(transform(node.getAttribute('transform') ?? ''))
    if (tag === 'svg' || tag === 'g') {
      for (const child of node.children) visit(child, paint, matrix)
    } else {
      if (Array.from(node.children).some((child) => !['title', 'desc'].includes(child.localName)))
        reject('Remove nested elements or animations from SVG shapes.')
      const shape = outline(node, paint)
      if (shape) {
        shape.transform(matrix)
        if (!Number.isFinite(shape.bounds.width + shape.bounds.height) || shape.bounds.isEmpty())
          reject('The SVG contains an empty or invalid shape.')
        shapes.push(shape)
      }
    }
  }
  visit(doc.documentElement, defaults, new paper.Matrix())
  if (!shapes.length) reject('No visible fills or strokes found.')
  const group = new paper.Group(shapes)
  const longest = Math.max(group.bounds.width, group.bounds.height)
  if (!Number.isFinite(longest) || longest <= 0) reject('Invalid artwork dimensions.')
  group.position = new paper.Point(0, 0)
  group.scale(30 / longest)
  return shapes.map((shape) => shape.pathData)
}
