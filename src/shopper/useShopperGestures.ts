import { useRef, useState, type PointerEvent } from 'react'
import type { CanvasViewport } from '../editor/canvas/useCanvasViewport'
import {
  bendBy,
  resizeGraphic,
  type Layer,
  type Measured,
  type Point,
  type Transform,
} from '../geometry/geometry'
import type { MerchantDraft } from '../merchant/draft.ts'
import type { ShopperEdit, ShopperEditOptions } from './session.ts'

type GestureOperation = 'move' | 'rotate' | 'resize' | 'bend' | 'pan'

type Drag = {
  pointerId: number
  operation: GestureOperation
  start: Point
  last?: Point
  layer?: Layer
  box?: Measured['localBounds']
  corner?: number
  preview?: Transform
  edit?: ShopperEdit
}

type Options = {
  preset: MerchantDraft
  measured: Measured[]
  select: (id: string) => void
  edit: (edit: ShopperEdit, options?: ShopperEditOptions) => boolean
  viewport: CanvasViewport
}

export type ShopperPreviewTransform = { layerId: string; transform: Transform } | null
type CanvasEvent = PointerEvent<SVGSVGElement>

function pointer(event: CanvasEvent): Point {
  const matrix = event.currentTarget.getScreenCTM()
  if (!matrix) return { x: 0, y: 0 }
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
  return { x: point.x, y: point.y }
}

function angle(p: Point, center: Point) {
  return (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI
}

function round(value: number) {
  return Math.round(value * 100) / 100
}

export function useShopperGestures({ preset, measured, select, edit, viewport }: Options) {
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<ShopperPreviewTransform>(null)
  const { unit } = viewport.view

  function begin(e: CanvasEvent) {
    if (e.button !== 0 || drag.current) return
    const target = e.target as Element
    const start = pointer(e)
    function capture(gesture: Omit<Drag, 'pointerId' | 'start'>) {
      drag.current = { ...gesture, pointerId: e.pointerId, start }
      e.currentTarget.setPointerCapture(e.pointerId)
    }

    const id = target.closest('[data-shopper-layer]')?.getAttribute('data-shopper-layer')
    const hit = id ? measured.find((item) => item.layer.id === id) : undefined
    const entry = id ? preset.startingLayers.find((row) => row.layer.id === id) : undefined
    if (!hit || !entry) {
      capture({ operation: 'pan', last: { x: e.clientX, y: e.clientY } })
      return
    }

    select(hit.layer.id)
    const grip = target.closest('[data-handle]')
    const handle = grip?.getAttribute('data-handle')
    const permissions = entry.permissions ?? { move: false, rotate: false, resize: false, bend: false }

    if (handle === 'rotate') {
      if (!permissions.rotate) return
      capture({ operation: 'rotate', layer: hit.layer })
      return
    }
    if (handle === 'resize') {
      if (!permissions.resize || hit.layer.type === 'text' || !hit.localBounds) return
      capture({
        operation: 'resize',
        layer: hit.layer,
        box: hit.localBounds,
        corner: Number(grip?.getAttribute('data-corner')),
      })
      return
    }
    if (handle === 'bend') {
      if (!permissions.bend || hit.layer.type !== 'text') return
      capture({ operation: 'bend', layer: hit.layer })
      return
    }
    if (handle) return
    if (!permissions.move) return
    capture({ operation: 'move', layer: hit.layer })
  }

  function move(e: CanvasEvent) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    if (d.operation === 'pan') {
      const last = d.last ?? { x: e.clientX, y: e.clientY }
      // Screen deltas stay stable while the viewBox shifts under the pointer.
      const dx = (e.clientX - last.x) * unit
      const dy = (e.clientY - last.y) * unit
      d.last = { x: e.clientX, y: e.clientY }
      if (dx || dy) viewport.panBy(dx, dy)
      return
    }
    const p = pointer(e)
    const layer = d.layer
    if (!layer) return
    const dx = p.x - d.start.x
    const dy = p.y - d.start.y

    if (d.operation === 'move') {
      const x = round(layer.x + dx)
      const y = round(layer.y + dy)
      d.preview = { x, y }
      d.edit = { type: 'move', layerId: layer.id, x, y }
    } else if (d.operation === 'rotate') {
      const raw = layer.rotation + angle(p, layer) - angle(d.start, layer)
      // Keep the sector, position and remaining fields untouched: rotation is
      // the only value sent through the shopper rules.
      const rotation = Math.round((((raw + 900) % 360) - 180) * 10) / 10
      d.preview = { rotation }
      d.edit = { type: 'rotate', layerId: layer.id, rotation }
    } else if (d.operation === 'resize' && layer.type !== 'text' && d.box) {
      // Shopper resizing keeps the layer anchor, so preview and commit both
      // apply only the new scale.
      const changes = resizeGraphic(layer, d.box, d.corner ?? 0, { x: dx, y: dy })
      d.preview = { x: layer.x, y: layer.y, scale: changes.scale }
      d.edit = { type: 'resize', layerId: layer.id, scale: changes.scale }
    } else if (d.operation === 'bend' && layer.type === 'text') {
      const radians = (layer.rotation * Math.PI) / 180
      const changes = bendBy(layer, (dx * Math.sin(radians) - dy * Math.cos(radians)) / unit)
      d.preview = changes
      d.edit = { type: 'bend', layerId: layer.id, ...changes }
    }
    if (d.preview) setPreview({ layerId: layer.id, transform: d.preview })
  }

  function finish(e: CanvasEvent) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    const released = e.type === 'pointerup'
    if (released && d.edit) edit(d.edit)
    drag.current = null
    setPreview(null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const handlers = {
    onPointerDown: begin,
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
  }

  return { handlers, preview }
}
