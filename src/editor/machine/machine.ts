import { z } from 'zod'
import type { Measured, Point } from '../../geometry/geometry.ts'
import { areaSize, sizedShape } from '../../geometry/surface.ts'
import { dragShape } from '../../geometry/templateGeometry.ts'

const length = z.number().min(0.01).max(10000)
export const fieldSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: length,
  height: length,
  // Previously saved fields describe a positioned fixture.
  mode: z.enum(['perLayer', 'fixed']).optional(),
  // Only manual assignments are stored. Derive every field center from the current artwork.
  groups: z
    .array(z.array(z.string().min(1)).min(1))
    .min(1)
    .refine((rows) => new Set(rows.flat()).size === rows.flat().length)
    .optional(),
})
export type MarkingField = z.infer<typeof fieldSchema>

const tolerance = 1e-7
function tooLarge(field: MarkingField, box: NonNullable<Measured['bounds']>) {
  return box.width > field.width + tolerance || box.height > field.height + tolerance
}

type Bounds = NonNullable<Measured['bounds']>
type Mark = Measured & { bounds: Bounds }
export type Setup = { layers: Mark[]; bounds: Bounds; fits: boolean; missing?: string[] }

export function canJoin(field: MarkingField, setup: Setup, bounds: Bounds) {
  return !tooLarge(field, setup.bounds.unite(bounds))
}

function group(layers: Mark[], field: MarkingField): Setup {
  const bounds = layers.reduce((box, m) => box.unite(m.bounds), layers[0].bounds)
  return { layers, bounds, fits: !tooLarge(field, bounds) }
}

function planSetups(field: MarkingField, marks: Mark[], incomplete: Set<string>) {
  const byId = new Map(marks.map((m) => [m.layer.id, m]))
  const setups: Setup[] = []
  for (const ids of field.groups ?? []) {
    const members: Mark[] = []
    for (const id of ids) {
      const m = byId.get(id)
      if (m) members.push(m)
      byId.delete(id)
    }
    if (members.length)
      setups.push({ ...group(members, field), missing: ids.filter((id) => incomplete.has(id)) })
  }
  // Sweep from left to right. In manual mode only unassigned marks can move.
  const pending = [...byId.values()].sort(
    (a, b) => a.bounds.left - b.bounds.left || a.bounds.top - b.bounds.top,
  )
  for (const m of pending) {
    const target = setups.find((s) => canJoin(field, s, m.bounds))
    if (target) {
      target.layers.push(m)
      target.bounds = target.bounds.unite(m.bounds)
    } else setups.push(group([m], field))
  }
  let best = setups
  // Try alternative partitions when the sweep needs more than two fields.
  // Bound the search so moving artwork stays responsive even on dense layouts.
  if (!field.groups && best.length > 2 && marks.length <= 20) {
    const partial: Setup[] = []
    let budget = 5000
    function search(index: number) {
      if (--budget < 0 || partial.length >= best.length || best.length === 2) return
      if (index === pending.length) {
        best = partial.slice()
        return
      }
      const m = pending[index]
      for (let i = 0; i < partial.length; i++) {
        const prev = partial[i]
        const bounds = prev.bounds.unite(m.bounds)
        if (tooLarge(field, bounds)) continue
        partial[i] = { bounds, layers: [...prev.layers, m], fits: true }
        search(index + 1)
        partial[i] = prev
      }
      partial.push(group([m], field))
      search(index + 1)
      partial.pop()
    }
    search(0)
  }
  // Keep the original SVG stacking order and stable numbering by first layer.
  const order = new Map(marks.map((m, i) => [m, i]))
  const rank = (m: Mark) => order.get(m)!
  for (const s of best) s.layers.sort((a, b) => rank(a) - rank(b))
  if (!field.groups) best.sort((a, b) => rank(a.layers[0]) - rank(b.layers[0]))
  return best
}

export function moveToSetup(setups: Setup[], id: string, destination: number) {
  const groups = setups.map((s) =>
    s.layers
      .map((m) => m.layer.id)
      .filter((value) => value !== id)
      .concat(s.missing ?? []),
  )
  if (destination === groups.length) groups.push([])
  groups[destination].push(id)
  return groups.filter((ids) => ids.length)
}

export function checkField(field: MarkingField | undefined, measured: Measured[], scaled: boolean) {
  let box: Measured['bounds']
  const oversized = new Set<string>()
  const marks: Mark[] = []
  const pinned = new Set(field?.groups?.flat())
  const incomplete = new Set<string>()
  for (const layer of measured) {
    if (layer.error || !layer.bounds || layer.bounds.isEmpty()) {
      incomplete.add(layer.layer.id)
      continue
    }
    box = box ? box.unite(layer.bounds) : layer.bounds
    if (field?.mode === 'perLayer') {
      if (tooLarge(field, layer.bounds)) {
        oversized.add(layer.layer.id)
        // Never silently export the rest of a manually assigned setup.
        if (!pinned.has(layer.layer.id)) continue
      }
      marks.push({ ...layer, bounds: layer.bounds })
    }
  }
  if (!scaled || !box) return { fit: 'unknown' } as const
  if (!field) return { fit: 'unknown', box } as const
  const exceeds = tooLarge(field, box)
  if (field.mode === 'perLayer') {
    const setups = planSetups(field, marks, incomplete)
    const outside = oversized.size > 0 || setups.some((s) => !s.fits)
    return {
      fit: outside ? 'outside' : incomplete.size ? 'unknown' : 'inside',
      box,
      oversized,
      setups,
      separate: !incomplete.size && !outside && setups.length > 1,
    } as const
  }
  if (incomplete.size) return { fit: 'unknown' } as const
  const dx = Math.abs(field.x - box.center.x) + (box.width - field.width) / 2
  const dy = Math.abs(field.y - box.center.y) + (box.height - field.height) / 2
  if (Math.max(dx, dy) > tolerance) return { fit: 'outside', box, exceeds } as const
  return { fit: 'inside', box } as const
}

export function dragField(field: MarkingField | undefined, handle: string, start: Point, end: Point) {
  if (field?.mode === 'perLayer') {
    if (handle === 'move') return
    // Resize about the selected setup's center, keeping the fixed coordinates for later.
    const result = fieldSchema.safeParse({
      ...field,
      width: field.width + (handle.includes('e') ? 2 : -2) * (end.x - start.x),
      height: field.height + (handle.includes('s') ? 2 : -2) * (end.y - start.y),
    })
    return result.success ? result.data : undefined
  }
  if (field && handle === 'move')
    return { ...field, x: field.x + (end.x - start.x), y: field.y + (end.y - start.y) }
  const result = field
    ? areaSize(dragShape(sizedShape('Rectangle', field), handle, start, end))
    : areaSize({ kind: 'Rectangle', points: [start, end] })
  return fieldSchema.safeParse(result).success ? { ...field, ...result } : undefined
}
