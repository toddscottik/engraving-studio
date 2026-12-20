import { useEffect, useState } from 'react'
import { useElementSize } from '@mantine/hooks'
import { rulerSize } from './Guides'
import { frame, type Surface } from '../../geometry/surface'

export function useCanvasViewport(
  surface: Surface,
  showRulers: boolean,
  marking: boolean,
  editingField: boolean,
) {
  const item = frame(surface)
  const { width, height, offset, scaled } = item
  const [zoom, setZoom] = useState(1)
  const [center, setCenter] = useState({ x: 0, y: 0 })
  const [pan, setPan] = useState(false)
  useEffect(() => {
    if (marking || editingField) setPan(false)
  }, [marking, editingField])

  const span = (surface.photo || surface.reference ? Math.max(width, height) * 1.04 : 257) / zoom
  const origin =
    surface.photo || surface.reference
      ? { x: offset.x + width / 2, y: offset.y + height / 2 }
      : { x: 0, y: 0 }
  const stage = useElementSize<HTMLDivElement>()
  const inset = scaled && showRulers ? rulerSize : 0
  // Fit the item above the floating toolbar while the rulers span the full canvas.
  const topPadding = 5,
    bottomPadding = 53
  const unit = span / Math.max(1, Math.min(stage.width, stage.height - topPadding - bottomPadding) - inset)
  const viewSpan = Math.max(1, Math.min(stage.width, stage.height)) * unit
  const focus = {
    x: origin.x + center.x - (inset * unit) / 2,
    y: origin.y + center.y + ((bottomPadding - topPadding - inset) * unit) / 2,
  }
  const start = { x: focus.x - (stage.width * unit) / 2, y: focus.y - (stage.height * unit) / 2 }
  const view = { start, unit, inset, width: stage.width, height: stage.height }
  const viewBox = [focus.x - viewSpan / 2, focus.y - viewSpan / 2, viewSpan, viewSpan].join(' ')

  function panBy(dx: number, dy: number) {
    setCenter({ x: center.x - dx, y: center.y - dy })
  }
  function fit() {
    setZoom(1)
    setCenter({ x: 0, y: 0 })
    setPan(false)
  }

  return { item, view, viewBox, focus, stageRef: stage.ref, pan, panBy, zoom, setZoom, setPan, fit }
}

export type CanvasViewport = ReturnType<typeof useCanvasViewport>
