import { z } from 'zod'
import type { Measured, Point } from './geometry.ts'
import { areaSize, sizedShape } from './surface.ts'
import { dragShape } from './templateGeometry.ts'

const length = z.number().min(.01).max(10000)
export const fieldSchema = z.object({
  x:z.number(), y:z.number(), width:length, height:length,
})
export type MarkingField = z.infer<typeof fieldSchema>

// For an axis-aligned rectangular field, the extrema of the actual transformed
// ink are sufficient. Item validity is deliberately independent of this check.
export function checkField(field: MarkingField | undefined, measured: Measured[], scaled: boolean) {
  let box: Measured['bounds']
  for (const layer of measured) {
    if (layer.error || !layer.bounds || layer.bounds.isEmpty()) return { fit:'unknown' } as const
    box = box ? box.unite(layer.bounds) : layer.bounds
  }
  if (!scaled || !box) return { fit:'unknown' } as const
  if (!field) return { fit:'unknown', box } as const
  const dx = Math.abs(field.x-box.center.x) + (box.width-field.width)/2
  const dy = Math.abs(field.y-box.center.y) + (box.height-field.height)/2
  const exceeds = box.width > field.width+1e-7 || box.height > field.height+1e-7
  if (Math.max(dx,dy) > 1e-7) return { fit:'outside', box, exceeds } as const
  return { fit:'inside', box } as const
}

export function dragField(field: MarkingField | undefined, handle: string, start: Point, end: Point) {
  if (field && handle === 'move') return { ...field,x:field.x+(end.x-start.x),y:field.y+(end.y-start.y) }
  const result = field
    ? areaSize(dragShape(sizedShape('Rectangle',field),handle,start,end))
    : areaSize({ kind:'Rectangle',points:[start,end] })
  return fieldSchema.safeParse(result).success ? result : undefined
}
