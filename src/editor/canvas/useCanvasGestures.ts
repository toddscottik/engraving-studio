import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { alignMove } from '../../geometry/alignment'
import type { CanvasProps } from './Canvas'
import {
  bendBy,
  resizeGraphic,
  type Layer,
  type Measured,
  type Point,
  type Transform,
} from '../../geometry/geometry'
import { pointer } from '../artwork/ink'
import { dragField, type MarkingField } from '../machine/machine'
import type { CanvasViewport } from './useCanvasViewport'
import { useGuideDrag, type GuideDrag } from './useGuideDrag'

type Gesture =
  | { operation: 'pan' }
  | { operation: 'template' }
  | { operation: 'guide'; guide: GuideDrag }
  | { operation: 'field'; field?: MarkingField; handle: string }
  | {
      operation: 'move' | 'rotate' | 'bend' | 'resize'
      layer: Layer
      bounds: Measured['bounds']
      box: Measured['localBounds']
      corner: number
      changes?: Transform
    }

type Drag = Gesture & { pointerId: number; start: Point }
type CanvasEvent = PointerEvent<SVGSVGElement>

function angle(p: Point, center: Point) {
  return (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI
}

type GestureProps = Pick<
  CanvasProps,
  | 'measured'
  | 'templateMode'
  | 'preview'
  | 'drawing'
  | 'pen'
  | 'tools'
  | 'field'
  | 'editingField'
  | 'onField'
  | 'select'
  | 'onTransform'
  | 'lines'
  | 'alignment'
  | 'changeGuides'
>

export function useCanvasGestures(props: GestureProps, viewport: CanvasViewport) {
  const {
    measured,
    templateMode,
    preview,
    drawing,
    pen,
    tools,
    field,
    editingField,
    onField,
    select,
    onTransform,
    lines,
    alignment,
    changeGuides,
  } = props
  const {
    view,
    pan,
    panBy,
    item: { offset, width, height, scaled },
  } = viewport
  const { unit } = view
  const hand = (pan || preview) && !drawing
  const visible = scaled && !preview && alignment.visible
  const guides = useGuideDrag(view, lines, visible, changeGuides)
  const { cancel: cancelGuide } = guides
  const [hits, setHits] = useState<number[]>([])
  const draft = templateMode ? tools.draft : null
  const polygon = draft?.mode === 'Polygon' ? draft : null
  const [hover, setHover] = useState<{ points: Point[]; point: Point } | null>(null)
  const drag = useRef<Drag | null>(null)
  useEffect(() => {
    function cancel(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (drag.current?.operation === 'guide') {
        drag.current = null
        cancelGuide()
      } else if (drag.current?.operation === 'field') {
        drag.current = null
        onField(undefined, true)
      }
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [cancelGuide, onField])

  function begin(e: CanvasEvent) {
    if (e.button !== 0 || drag.current) return
    setHover(null)
    const target = e.target as Element
    const start = pointer(e)
    function capture(gesture: Gesture) {
      drag.current = { ...gesture, pointerId: e.pointerId, start }
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    // Rulers take priority over the drawing surface, including overlapping field handles.
    const guide = guides.begin(target, start)
    if (guide) {
      if (!draft) capture({ operation: 'guide', guide })
      return
    }
    if (editingField && !pan && (!field || target.closest('[data-machine]'))) {
      const handle = target.closest('[data-grip]')?.getAttribute('data-grip') ?? 'move'
      return capture({ operation: 'field', field, handle })
    }
    if (templateMode && !pan && tools.gesture.begin(target, start, unit))
      return capture({ operation: 'template' })
    const id = target.closest('[data-layer]')?.getAttribute('data-layer')
    const hit = editingField ? undefined : measured.find((m) => m.layer.id === id)
    if (hand || !hit) return capture({ operation: 'pan' })
    const grip = target.closest('[data-handle]')
    const handle = grip?.getAttribute('data-handle')
    const operation = handle === 'rotate' || handle === 'bend' || handle === 'resize' ? handle : 'move'
    select(hit.layer.id)
    capture({
      operation,
      layer: hit.layer,
      bounds: hit.bounds,
      box: hit.localBounds,
      corner: Number(grip?.getAttribute('data-corner')),
    })
  }

  function move(e: CanvasEvent) {
    const d = drag.current
    if (!d && polygon?.points.length && !pan && e.pointerType !== 'touch') {
      const point = pointer(e)
      const inside =
        point.x >= offset.x &&
        point.x <= offset.x + width &&
        point.y >= offset.y &&
        point.y <= offset.y + height
      setHover(
        inside && !(e.target as Element).closest('[data-grip]') ? { points: polygon.points, point } : null,
      )
      return
    }
    if (!d || d.pointerId !== e.pointerId) return
    if (d.operation === 'guide') return guides.move(e, d.guide)
    const p = pointer(e)
    if (d.operation === 'template') return tools.gesture.update(p, false)
    const dx = p.x - d.start.x,
      dy = p.y - d.start.y
    if (d.operation === 'field') {
      onField(Math.hypot(dx, dy) < 2 * unit ? undefined : dragField(d.field, d.handle, d.start, p), false)
      return
    }
    if (d.operation === 'pan') return panBy(dx, dy)
    const { layer } = d
    if (d.operation === 'resize' && layer.type !== 'text' && d.box) {
      d.changes = resizeGraphic(layer, d.box, d.corner, { x: dx, y: dy })
    } else if (d.operation === 'rotate') {
      const degrees = layer.rotation + angle(p, layer) - angle(d.start, layer)
      d.changes = { rotation: Math.round((((degrees + 900) % 360) - 180) * 10) / 10 }
    } else if (d.operation === 'bend' && layer.type === 'text') {
      const radians = (layer.rotation * Math.PI) / 180
      d.changes = bendBy(layer, (dx * Math.sin(radians) - dy * Math.cos(radians)) / unit)
    } else {
      const targets = visible && alignment.snap && !e.altKey ? lines : []
      const result = alignMove(layer, d.bounds, { x: dx, y: dy }, targets, unit)
      d.changes = result.position
      setHits(result.hits)
    }
    onTransform(d.changes, false)
  }

  function finish(e: CanvasEvent) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    const released = e.type === 'pointerup'
    setHits([])
    switch (d.operation) {
      case 'guide':
        guides.finish(e, d.guide, d.start)
        break
      case 'field': {
        const p = pointer(e)
        const moved = released && Math.hypot(p.x - d.start.x, p.y - d.start.y) >= 2 * unit
        onField(moved ? dragField(d.field, d.handle, d.start, p) : undefined, true)
        break
      }
      case 'template':
        tools.gesture.finish(pointer(e), !released)
        break
      case 'pan':
        break
      default:
        if (d.changes) onTransform(released ? d.changes : null, true)
    }
    drag.current = null
  }
  const dragEvents = {
    onPointerDown: begin,
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
  }

  const controls = {
    onPointerLeave: () => setHover(null),
    onDoubleClick: polygon && !pan ? tools.finishPolygon : undefined,
    ...(drawing
      ? {
          ...pen.events,
          onPointerDown(e: CanvasEvent) {
            if (!(e.target as Element).closest('[data-ruler]')) pen.events.onPointerDown(e)
          },
        }
      : dragEvents),
  }

  return {
    controls,
    hand,
    hits,
    moving: guides.moving,
    display: guides.display,
    draft,
    polygon,
    cursor: hover && hover.points === polygon?.points && !pan ? hover.point : undefined,
  }
}
