import { useCallback, useState, type PointerEvent } from 'react'
import { guidePosition, type Guide } from '../../geometry/alignment'
import type { Point } from '../../geometry/geometry'
import { pointer } from '../artwork/ink'
import type { CanvasViewport } from './useCanvasViewport'

export type GuideDrag = { axis: Guide['axis']; index: number; offset: number }

export function useGuideDrag(
  view: CanvasViewport['view'],
  lines: Guide[],
  visible: boolean,
  changeGuides: (lines: Guide[]) => void,
) {
  const { start, unit, inset, width, height } = view
  const [moving, setMoving] = useState<{ line: Guide; index: number; point: Point; outside: boolean }>()
  const display = visible || moving ? [...lines] : []
  if (moving) {
    if (moving.outside) display.splice(moving.index, 1)
    else display[moving.index] = moving.line
  }

  function begin(target: Element, origin: Point): GuideDrag | undefined {
    const ruler = target.closest('[data-ruler]')?.getAttribute('data-ruler')
    const index = Number(
      target.closest('[data-guide]')?.getAttribute('data-guide') ??
        target.getAttribute('data-marker') ??
        lines.length,
    )
    if (!ruler && index >= lines.length) return
    const line = lines[index]
    const axis = line?.axis ?? (ruler === 'x' ? 'y' : 'x')
    return { axis, index, offset: line && !ruler ? line.position - origin[axis] : 0 }
  }

  function guideAt(e: PointerEvent<SVGSVGElement>, guide: GuideDrag) {
    const p = pointer(e)
    const { axis, index, offset } = guide
    const point = { x: (p.x - start.x) / unit, y: (p.y - start.y) / unit }
    const outside = point.x < inset || point.y < inset || point.x > width || point.y > height
    const position = guidePosition(p[axis] + offset, unit, e.altKey)
    return { line: { axis, position }, index, point, outside }
  }

  function finish(e: PointerEvent<SVGSVGElement>, guide: GuideDrag, origin: Point) {
    const p = pointer(e)
    if (e.type === 'pointerup' && Math.hypot(p.x - origin.x, p.y - origin.y) >= unit) {
      const { index, line, outside } = guideAt(e, guide)
      const next = [...lines]
      if (outside) {
        if (lines[index]) changeGuides(lines.filter((_, i) => i !== index))
      } else if (!lines.some((g) => g.axis === line.axis && g.position === line.position)) {
        next[index] = line
        changeGuides(next)
      }
    }
    setMoving(undefined)
  }

  const cancel = useCallback(() => setMoving(undefined), [])
  return {
    moving,
    display,
    begin,
    finish,
    move: (e: PointerEvent<SVGSVGElement>, guide: GuideDrag) => setMoving(guideAt(e, guide)),
    cancel,
  }
}
