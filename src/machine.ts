import { z } from 'zod'
import type { Measured, Point } from './geometry.ts'
import { areaSize, sizedShape } from './surface.ts'
import { dragShape } from './templateGeometry.ts'

const length = z.number().min(.01).max(10000)
export const fieldSchema = z.object({
  x:z.number(), y:z.number(), width:length, height:length,
  // Previously saved fields describe a positioned fixture.
  mode:z.enum(['perLayer','fixed']).optional(),
})
export type MarkingField = z.infer<typeof fieldSchema>

const tolerance = 1e-7
function tooLarge(field:MarkingField, box:NonNullable<Measured['bounds']>) {
  return box.width > field.width + tolerance || box.height > field.height + tolerance
}

// Each layer is a complete engraving. Repositioning can change its center,
// never its size or the relative positions of its glyphs, paths or strokes.
export function checkField(field: MarkingField | undefined, measured: Measured[], scaled: boolean) {
  let box: Measured['bounds']
  const oversized = new Set<string>()
  let incomplete = false
  for (const layer of measured) {
    if (layer.error || !layer.bounds || layer.bounds.isEmpty()) {
      incomplete = true
      continue
    }
    box = box ? box.unite(layer.bounds) : layer.bounds
    if (field && tooLarge(field,layer.bounds)) oversized.add(layer.layer.id)
  }
  if (!scaled || !box) return { fit:'unknown' } as const
  if (!field) return { fit:'unknown', box } as const
  const exceeds = tooLarge(field,box)
  if (field.mode === 'perLayer') {
    return {
      fit:oversized.size ? 'outside' : incomplete ? 'unknown' : 'inside', box, oversized,
      separate:!incomplete && !oversized.size && exceeds,
    } as const
  }
  if (incomplete) return { fit:'unknown' } as const
  const dx = Math.abs(field.x-box.center.x) + (box.width-field.width)/2
  const dy = Math.abs(field.y-box.center.y) + (box.height-field.height)/2
  if (Math.max(dx,dy) > tolerance) return { fit:'outside', box, exceeds } as const
  return { fit:'inside', box } as const
}

export function dragField(field: MarkingField | undefined, handle: string, start: Point, end: Point) {
  if (field?.mode === 'perLayer') {
    if (handle === 'move') return
    // Resize about the selected engraving's center, keeping the fixed setup for later.
    const result = fieldSchema.safeParse({
      ...field,
      width:field.width + (handle.includes('e') ? 2 : -2)*(end.x-start.x),
      height:field.height + (handle.includes('s') ? 2 : -2)*(end.y-start.y),
    })
    return result.success ? result.data : undefined
  }
  if (field && handle === 'move') return { ...field,x:field.x+(end.x-start.x),y:field.y+(end.y-start.y) }
  const result = field
    ? areaSize(dragShape(sizedShape('Rectangle',field),handle,start,end))
    : areaSize({ kind:'Rectangle',points:[start,end] })
  return fieldSchema.safeParse(result).success ? { ...field,...result } : undefined
}
