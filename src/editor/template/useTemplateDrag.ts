import { useEffect, useRef, useState } from 'react'
import type { Point } from '../../geometry/geometry'
import type { Design } from '../../store'
import { frame, type Shape } from '../../geometry/surface'
import { dragSector, dragShape, drawSector, validShape } from '../../geometry/templateGeometry'

type Mode = Shape['kind'] | 'Distance' | 'Diameter' | 'Sector'
export type Draft = { mode: Mode; points: Point[]; exclusion?: number }
type Gesture = {
  start: Point
  index: number
  action: string
  draft: Draft | null
  original: Design
  moved: boolean
  tolerance: number
}

export function withShape(design: Design, index: number, shape: Shape): Design {
  const { surface } = design
  if (index < 0) return { ...design, surface: { ...surface, boundary: shape } }
  const exclusions = surface.exclusions.slice()
  exclusions[index] = shape
  return { ...design, surface: { ...surface, exclusions } }
}

type Props = {
  design: Design
  commit: (next: Design) => void
  draft: Draft | null
  setDraft: (d: Draft | null) => void
  select: (index: number, corner?: number) => void
  setError: (message: string) => void
  finishPoints: (draft: Draft) => void
}

export function useTemplateDrag({ design, commit, draft, setDraft, select, setError, finishPoints }: Props) {
  const gesture = useRef<Gesture | null>(null)
  const [preview, setPreview] = useState<{ design: Design; movingBody: boolean } | null>(null)
  function reset() {
    gesture.current = null
    setPreview(null)
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      reset()
      setDraft(null)
      setError('')
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [setDraft, setError])

  function begin(target: Element, start: Point, unit: number) {
    const index = Number(target.closest('[data-region]')?.getAttribute('data-region') ?? -1)
    const handle = target.closest('[data-grip]')?.getAttribute('data-grip')
    const action = handle ?? (target.closest('[data-region]') ? 'move' : 'draw')
    const boundary = design.surface.boundary
    const redraw =
      !draft && action === 'draw' && boundary && boundary.kind !== 'Polygon' ? boundary.kind : null
    if (!draft && !redraw && action === 'draw') return false
    if (!draft) select(index, handle && /^\d+$/.test(handle) ? Number(handle) : undefined)
    setError('')
    gesture.current = {
      start,
      index: draft?.exclusion ?? index,
      action,
      original: design,
      draft,
      moved: false,
      tolerance: unit * 2,
    }
    return true
  }

  function update(p: Point, done: boolean) {
    const g = gesture.current
    if (!g) return
    const { start, index, action, original, draft: initial } = g
    if (done) reset()
    if (original !== design) return
    if (Math.hypot(p.x - start.x, p.y - start.y) >= g.tolerance) g.moved = true
    if (!g.moved && !initial) return
    const { surface, sector } = original
    const { offset, width, height } = frame(surface)
    const inside = (q: Point) =>
      q.x >= offset.x && q.y >= offset.y && q.x <= offset.x + width && q.y <= offset.y + height
    if (action === 'draw' && !inside(start)) {
      if (done) setError('Start inside the photo.')
      return
    }
    const end = {
      x: Math.max(offset.x, Math.min(offset.x + width, p.x)),
      y: Math.max(offset.y, Math.min(offset.y + height, p.y)),
    }
    const mode = initial?.mode ?? (action === 'draw' ? surface.boundary?.kind : undefined)
    if (mode === 'Polygon' || mode === 'Distance' || mode === 'Diameter') {
      if (!initial) return
      const points = [...initial.points]
      if (action !== 'draw') {
        if (mode === 'Polygon' && action === '0' && points.length >= 3 && !g.moved && done) {
          finishPoints(initial)
          return
        }
        if (!g.moved) return
        points[Number(action)] = end
      } else if (mode === 'Distance' && !points.length && g.moved) {
        points.push(start, end)
      } else if (mode === 'Polygon' || points.length < (mode === 'Distance' ? 2 : 4)) {
        points.push(end)
      }
      setDraft({ ...initial, points })
      return
    }
    if (!g.moved) return
    let next: Design | undefined
    if (mode === 'Sector') {
      const marked = drawSector(start, end)
      if (marked) next = { ...original, sector: marked }
    } else if (mode) {
      const shape = { kind: mode, points: [start, end] }
      if (validShape(shape)) next = withShape(original, index, shape)
    } else {
      const shape = index < 0 ? surface.boundary : surface.exclusions[index]
      if (shape) {
        const adjusted = dragShape(shape, action, start, p)
        if (validShape(adjusted)) next = withShape(original, index, adjusted)
      } else if (index === -1 && shape === undefined) {
        next = { ...original, sector: dragSector(sector, action, start, p) }
      }
    }
    if (!done) {
      setPreview(next ? { design: next, movingBody: action === 'move' } : null)
    } else if (next) {
      commit(next)
      select(index)
      setDraft(null)
    } else
      setError(
        mode === 'Sector'
          ? 'Drag clockwise between different radii.'
          : 'Use a larger shape with no crossing edges.',
      )
  }

  function finish(p: Point, cancelled: boolean) {
    if (cancelled) {
      if (gesture.current) setDraft(gesture.current.draft)
      reset()
    } else update(p, true)
  }
  return { begin, update, finish, reset, preview: preview?.design, movingBody: preview?.movingBody }
}
