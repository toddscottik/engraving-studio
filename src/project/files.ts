import paper from 'paper'
import { z } from 'zod'
import { exampleSurface, frame, surfaceSchema, type Surface } from '../geometry/surface.ts'
import type { Design } from '../store'
import { fontNames } from '../geometry/geometry.ts'
import { fieldSchema } from '../editor/machine/machine.ts'
import { guideSchema } from '../geometry/alignment.ts'

const coordinate = z.number()
const point = z.object({ x: coordinate, y: coordinate })
const base = point.extend({
  id: z.string().min(1),
  rotation: z.number().min(-360).max(360),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
})
const graphic = base.extend({ name: z.string(), scale: z.number().positive().max(100) })
const customFont = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().min(1).max(256),
  glyphs: z
    .array(
      z.object({
        data: z.string(),
        advance: z.number(),
        kerning: z.number(),
        missing: z.boolean(),
      }),
    )
    .max(128),
})
const currentVersion = 3
export const sectorSchema = z
  .object({
    inner: z.number().min(0.1),
    outer: z.number().max(10000),
    angle: z.number().min(-180).max(180),
    sweep: z.number().min(1).max(360),
  })
  .refine((s) => s.outer - s.inner >= 0.1 - 1e-8)
export const layerSchema = z.discriminatedUnion('type', [
  base.extend({
    type: z.literal('text'),
    text: z.string().max(128),
    size: z.number().min(1).max(60),
    font: z.union([z.enum(fontNames), customFont]).default('Inter'),
    spacing: z.number().min(-5).max(30).default(0),
    curved: z.boolean(),
    direction: z.enum(['up', 'down']).default('up'),
    radius: z.number().min(5).max(1000),
  }),
  graphic.extend({
    type: z.literal('drawing'),
    lines: z.array(z.array(point).min(1)).min(1),
    pen: z.number().min(0.1).max(8),
  }),
  // Older files only have outlines. Original XML is archival data, never rendered.
  graphic.extend({
    type: z.literal('svg'),
    paths: z.array(z.string().min(1)).min(1),
    sourceSvg: z.string().optional(),
  }),
])
const project = z.object({
  version: z.union([z.literal(1), z.literal(2), z.literal(currentVersion)]),
  units: z.literal('mm').optional(),
  template: z.enum(['pass-quest-56-v1', 'photo']),
  design: z.object({
    surface: surfaceSchema.optional(),
    markingField: fieldSchema.optional(),
    guides: z.array(guideSchema).optional(),
    sector: sectorSchema,
    layers: z.array(layerSchema).refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length),
  }),
})

export class ProjectError extends Error {}

// Shared by personal projects and merchant presets so both validate the same
// calibration and stored artwork geometry.
export function validateDesignGeometry(surface: Surface, layers: Design['layers']) {
  try {
    frame(surface)
  } catch {
    throw new ProjectError('The saved calibration points or reference size are invalid.')
  }
  for (const layer of layers) {
    if (layer.type === 'svg') layer.paths.forEach(validatePath)
    if (layer.type === 'text' && typeof layer.font !== 'string') {
      if (layer.font.glyphs.length !== Array.from(layer.text.normalize()).length)
        throw Error('Invalid lettering')
      for (const glyph of layer.font.glyphs) if (glyph.data) validatePath(glyph.data)
    }
  }
}

function checkedProject(value: unknown) {
  const file = project.parse(value)
  const { design, version, template } = file
  if (version >= 3 && !file.units) throw new ProjectError('The project is missing its measurement units.')
  if ((version >= 2 && !design.surface) || (template === 'photo') !== !!design.surface?.photo)
    throw new ProjectError('The project is missing its template or reference photo.')
  const surface = design.surface ?? exampleSurface
  validateDesignGeometry(surface, design.layers)
  return { ...file, design: { ...design, surface } }
}

export function openProject(text: string): Design {
  const data = JSON.parse(text)
  if (typeof data?.version === 'number' && data.version > currentVersion)
    throw new ProjectError('This project needs a newer version of Engraving Studio.')
  return checkedProject(data).design
}

export function serializeProject(design: Design) {
  return JSON.stringify(
    checkedProject({
      version: currentVersion,
      units: 'mm',
      template: design.surface.photo ? 'photo' : 'pass-quest-56-v1',
      design,
    }),
  )
}

export function saveProject(design: Design) {
  download('studio.engraving.json', 'application/json', serializeProject(design))
}

export async function photoSize(src: string) {
  const image = new Image()
  image.src = src
  await image.decode()
  return { width: image.naturalWidth, height: image.naturalHeight }
}

export async function readProjectFile(text: string) {
  const design = openProject(text)
  const { photo } = design.surface
  if (photo) {
    const size = await photoSize(photo.src).catch(() => {
      throw new ProjectError('The embedded reference photo could not be decoded.')
    })
    if (size.width !== photo.width || size.height !== photo.height)
      throw new ProjectError('The reference photo dimensions do not match the saved template.')
  }
  return design
}

function validatePath(data: string) {
  if (!/^\s*[Mm]/.test(data)) throw Error('Missing path')
  const shape = new paper.CompoundPath(data)
  if (shape.isEmpty() || !Number.isFinite(shape.bounds.width + shape.bounds.height))
    throw Error('Invalid path')
  return shape
}

export { readArtwork } from './svg.ts'

export { artworkSvg } from '../export/output.ts'

export function download(name: string, type: string, content: BlobPart) {
  const href = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(href), 10000)
}
