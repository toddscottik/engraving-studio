import paper from 'paper'
import { z } from 'zod'
import { exampleSurface, frame, surfaceSchema, type Surface } from './surface.ts'
import type { Design } from './store'
import { fontNames, type Measured } from './geometry.ts'

const coordinate = z.number()
const point = z.object({ x: coordinate, y: coordinate })
const base = point.extend({
  id: z.string().min(1), rotation: z.number().min(-360).max(360),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
})
const graphic = base.extend({ name: z.string(), scale: z.number().positive().max(100) })
const customFont = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().min(1).max(256),
  glyphs: z.array(z.object({
    data: z.string(), advance: z.number(), kerning: z.number(), missing: z.boolean(),
  })).max(128),
})
const project = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  template: z.enum(['pass-quest-56-v1', 'photo']),
  design: z.object({
    surface: surfaceSchema.optional(),
    sector: z.object({
      inner: z.number().min(.1), outer: z.number().max(10000),
      angle: z.number().min(-180).max(180), sweep: z.number().min(1).max(360),
    }).refine(s => s.outer - s.inner >= .1 - 1e-8),
    layers: z.array(z.discriminatedUnion('type', [
      base.extend({ type: z.literal('text'), text: z.string().max(128), size: z.number().min(1).max(60),
        font: z.union([z.enum(fontNames), customFont]).default('Inter'), spacing: z.number().min(-5).max(30).default(0),
        curved: z.boolean(), direction: z.enum(['up', 'down']).default('up'), radius: z.number().min(5).max(1000) }),
      graphic.extend({ type: z.literal('drawing'), lines: z.array(z.array(point).min(1)).min(1), pen: z.number().min(.1).max(8) }),
      graphic.extend({ type: z.literal('svg'), paths: z.array(z.string().min(1)).min(1) }),
    ])).refine(rows => new Set(rows.map(r => r.id)).size === rows.length),
  }),
})

export function openProject(text: string): Design {
  const { design, version, template } = project.parse(JSON.parse(text))
  if ((version === 2 && !design.surface) || (template === 'photo') !== !!design.surface?.photo) throw Error('Missing template')
  const surface = design.surface ?? exampleSurface
  frame(surface)
  for (const layer of design.layers) {
    if (layer.type === 'svg') layer.paths.forEach(validatePath)
    if (layer.type === 'text' && typeof layer.font !== 'string') {
      if (layer.font.glyphs.length !== Array.from(layer.text.normalize()).length) throw Error('Invalid lettering')
      for (const glyph of layer.font.glyphs) if (glyph.data) validatePath(glyph.data)
    }
  }
  return { ...design, surface }
}

export function saveProject(design: Design) {
  const file = project.parse({ version: 2, template: design.surface.photo ? 'photo' : 'pass-quest-56-v1', design })
  download('studio.engraving.json', 'application/json', JSON.stringify(file))
}

function validatePath(data: string) {
  if (!/^\s*[Mm]/.test(data)) throw Error('Missing path')
  const shape = new paper.CompoundPath(data)
  if (shape.isEmpty() || !Number.isFinite(shape.bounds.width + shape.bounds.height)) throw Error('Invalid path')
  return shape
}

// Accept a deliberately narrow subset. Only parsed path coordinates reach React.
export function readArtwork(source: string) {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  if (doc.documentElement.localName !== 'svg' || doc.querySelector('parsererror')) throw Error()
  const shapes: paper.CompoundPath[] = []
  for (const node of doc.querySelectorAll('*')) {
    if (!['svg','g','path','title','desc'].includes(node.localName)) throw Error()
    if (node.matches('[style],[transform],[mask],[clip-path],[filter],[opacity],[fill-opacity],[display],[visibility],[fill-rule="evenodd"],[fill="none"],[stroke]:not([stroke="none"])')) throw Error()
    if (node.localName === 'path') shapes.push(validatePath(node.getAttribute('d') ?? ''))
  }
  if (!shapes.length) throw Error()
  const group = new paper.Group(shapes)
  const longest = Math.max(group.bounds.width, group.bounds.height)
  if (!longest) throw Error()
  group.position = new paper.Point(0, 0)
  group.scale(30 / longest)
  return shapes.map(shape => shape.pathData)
}

export function artworkSvg(measured: Measured[], surface: Surface = exampleSurface) {
  if (!measured.length || measured.some(m => !m.valid)) throw Error('Invalid placement')
  const { width: w, height: h, offset: {x,y}, scaled } = frame(surface)
  if (!scaled || surface.boundary === null) throw Error('Set the photo scale and area before exporting')
  const paths = measured.flatMap(m => m.paths.map(d => '<path d="' + d + '"/>'))
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + 'mm" height="' + h +
    'mm" viewBox="' + [x, y, w, h].join(' ') + '">\n' + paths.join('\n') + '\n</svg>'
}

export function download(name: string, type: string, content: string) {
  const href = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(href), 10000)
}
