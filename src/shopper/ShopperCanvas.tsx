import { useMemo } from 'react'
import { Minus, Plus, Scan } from 'lucide-react'
import photo from '../../references/chainring/example.svg'
import { useCanvasViewport } from '../editor/canvas/useCanvasViewport'
import { measure, type Caption, type Fonts, type Layer, type Measured } from '../geometry/geometry'
import type { engravingArea } from '../geometry/surface'
import type { MerchantDraft, StartingLayer } from '../merchant/draft'
import type { ShopperEdit, ShopperEditOptions } from './session.ts'
import { useShopperGestures } from './useShopperGestures'

type Props = {
  preset: MerchantDraft
  measured: Measured[]
  area: ReturnType<typeof engravingArea>
  fonts: Fonts
  selectedId: string
  onSelect: (id: string) => void
  onEdit: (edit: ShopperEdit, options?: ShopperEditOptions) => boolean
  footer?: boolean
  readOnly?: boolean
}

function layerName(layer: Layer) {
  return layer.type === 'text' ? layer.text || 'Empty caption' : layer.name
}

function resizeCursor(rotation: number, corner: number) {
  const diagonal = corner === 0 || corner === 3 ? 0 : 2
  return ['nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize'][
    (Math.round(rotation / 45) + diagonal + 8) % 4
  ]
}

function BendGuide({
  layer,
  baseline,
  unit,
}: {
  layer: Caption
  baseline: NonNullable<Measured['baseline']>
  unit: number
}) {
  const half = Math.max(Math.abs(baseline.length) / 2, 14 * unit)
  const sign = layer.direction === 'up' ? 1 : -1
  const angle = Math.min(half / layer.radius, Math.PI - 0.001)
  const gap = baseline.descent + 8 * unit
  const radius = Math.max(layer.radius * 0.5, layer.radius - sign * gap)
  const x = layer.curved ? radius * Math.sin(angle) : half
  const y = layer.curved ? sign * radius * (1 - Math.cos(angle)) : 0
  const arc = `A${radius} ${radius} 0 ${angle > Math.PI / 2 ? 1 : 0} ${sign > 0 ? 1 : 0} ${x} ${y}`
  const line = `M${-x} ${y} ${layer.curved ? arc : 'H' + x}`
  return (
    <g data-handle="bend" transform={`translate(0 ${gap})`} stroke="#70c1ff" fill="#fff">
      <title>Drag the guide up or down to bend the text</title>
      <path d={line} fill="none" stroke="transparent" strokeWidth={12 * unit} />
      <path d={line} fill="none" strokeWidth={1.7 * unit} />
      {[-1, 1].map((side) => (
        <circle key={side} cx={side * x} cy={y} r={2.6 * unit} strokeWidth={1.4 * unit} />
      ))}
      <circle r={5 * unit} stroke="#2387d4" strokeWidth={2 * unit} />
      <circle cy={6 * unit} r={12 * unit} fill="transparent" stroke="none" />
    </g>
  )
}

function ShopperHandles({
  measured,
  entry,
  unit,
}: {
  measured: Measured
  entry: StartingLayer
  unit: number
}) {
  const { localBounds: box, layer, baseline } = measured
  if (!box) return null
  const permissions = entry.permissions ?? { move: false, rotate: false, resize: false, bend: false }
  const canResize = permissions.resize && layer.type !== 'text'
  const canRotate = permissions.rotate
  const canBend = permissions.bend && layer.type === 'text' && !!baseline
  const gap = (canBend ? 5 : 10) * unit
  const top = box.top - gap
  return (
    <g
      data-layer={layer.id}
      data-shopper-layer={layer.id}
      transform={`translate(${layer.x} ${layer.y}) rotate(${layer.rotation})`}
    >
      <rect
        x={box.left - gap}
        y={top}
        width={box.width + 2 * gap}
        height={box.height + 2 * gap}
        stroke="#6ebaff"
        strokeWidth={unit}
        fill="none"
        pointerEvents="none"
      />
      {canResize &&
        [box.left - gap, box.right + gap, box.left - gap, box.right + gap].map((x, i) => (
          <g
            key={i}
            data-handle="resize"
            data-corner={i}
            style={{ cursor: resizeCursor(layer.rotation, i) }}
            transform={`translate(${x} ${i < 2 ? top : box.bottom + gap}) scale(${unit})`}
          >
            <title>Drag to resize proportionally</title>
            <circle r="10" fill="transparent" />
            <rect
              x="-4"
              y="-4"
              width="8"
              height="8"
              rx="1.5"
              fill="#fff"
              stroke="#246aa3"
              strokeWidth="1.5"
            />
          </g>
        ))}
      {canRotate && (
        <>
          <path d={`M${box.center.x} ${top}v${-20 * unit}`} stroke="#6ebaff" strokeWidth={unit} />
          <g data-handle="rotate" transform={`translate(${box.center.x} ${top - 22 * unit}) scale(${unit})`}>
            <title>Drag to rotate</title>
            <circle r="17" fill="transparent" />
            <circle r="11.5" fill="#fff" stroke="#246aa3" strokeWidth="1.5" />
            <path
              d="M5 -1a5 5 0 1 0-1 4M5 -5v4H1"
              fill="none"
              stroke="#155c97"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </>
      )}
      {canBend && layer.type === 'text' && baseline && (
        <BendGuide layer={layer} baseline={baseline} unit={unit} />
      )}
    </g>
  )
}

export function ShopperCanvas({
  preset,
  measured,
  area,
  fonts,
  selectedId,
  onSelect,
  onEdit,
  footer = true,
  readOnly = false,
}: Props) {
  const viewport = useCanvasViewport(preset.surface, false, false, false)
  const { item, view, viewBox, stageRef, zoom, setZoom, fit } = viewport
  const { width, height, offset } = item
  const { unit } = view
  const { handlers, preview } = useShopperGestures({
    preset,
    measured,
    select: onSelect,
    edit: onEdit,
    viewport,
  })

  const shown = useMemo(() => {
    if (!preview) return measured
    return measured.map((item) => {
      if (item.layer.id !== preview.layerId) return item
      try {
        return measure({ ...item.layer, ...preview.transform }, area, fonts)
      } catch {
        return item
      }
    })
  }, [area, fonts, measured, preview])

  const starting = new Map(preset.startingLayers.map((entry) => [entry.layer.id, entry]))
  const selectedEntry = starting.get(selectedId)
  const active = shown.find((item) => item.layer.id === selectedId)
  const activeName = active ? layerName(active.layer) : ''

  return (
    <section className="shopper-work">
      <div className="shopper-stage" ref={stageRef}>
        <svg
          className="shopper-canvas"
          viewBox={viewBox}
          aria-label="Shopper preview canvas"
          tabIndex={0}
          {...(readOnly ? {} : handlers)}
        >
          <defs>
            <pattern id="shopper-overflow" patternUnits="userSpaceOnUse" width="1.5" height="1.5">
              <rect width="1.5" height="1.5" fill="#d94221" />
              <path d="M0 1.5L1.5 0" stroke="#ffd8b6" strokeWidth=".55" />
            </pattern>
            <filter
              id="shopper-etched"
              colorInterpolationFilters="sRGB"
              x="-10%"
              y="-10%"
              width="120%"
              height="120%"
            >
              <feTurbulence type="fractalNoise" baseFrequency=".8 3.2" numOctaves="2" seed="12" />
              <feColorMatrix type="matrix" values=".6 0 0 0 .56  .6 0 0 0 .56  .6 0 0 0 .56  0 0 0 0 1" />
              <feBlend in2="SourceGraphic" mode="multiply" />
              <feComposite in2="SourceAlpha" operator="in" />
            </filter>
          </defs>
          <image
            href={preset.surface.photo?.src ?? photo}
            x={offset.x}
            y={offset.y}
            width={width}
            height={height}
          />
          {area.pathData && (
            <path
              data-shopper-area=""
              d={area.pathData}
              fill="#60afff"
              fillOpacity=".075"
              stroke="#64b1fa"
              strokeWidth={1.2 * unit}
              pointerEvents="none"
            />
          )}
          {preset.markingField && (
            <rect
              data-shopper-field=""
              x={preset.markingField.x - preset.markingField.width / 2}
              y={preset.markingField.y - preset.markingField.height / 2}
              width={preset.markingField.width}
              height={preset.markingField.height}
              fill="none"
              stroke="#7545b4"
              strokeWidth={unit}
              strokeDasharray={`${4 * unit} ${4 * unit}`}
              opacity={0.5}
              pointerEvents="none"
            />
          )}
          <g filter="url(#shopper-etched)">
            {shown.map(({ layer, paths, outside }) => {
              const entry = starting.get(layer.id)
              const movable = !readOnly && entry?.permissions?.move === true
              return (
                <g
                  key={layer.id}
                  data-layer={layer.id}
                  data-shopper-layer={entry ? layer.id : undefined}
                  data-movable={movable ? true : undefined}
                  fill={layer.color}
                >
                  {paths.map((d, index) => (
                    <path key={index} d={d} />
                  ))}
                  {outside.map((d, index) => (
                    <path key={'o' + index} data-crossing="" d={d} fill="url(#shopper-overflow)" />
                  ))}
                </g>
              )
            })}
          </g>
          {!readOnly && active && selectedEntry && (
            <ShopperHandles measured={active} entry={selectedEntry} unit={unit} />
          )}
        </svg>
        <div className="shopper-viewport" role="group" aria-label="Zoom controls">
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoom <= 0.5}
            onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
          >
            <Minus />
          </button>
          <span aria-live="polite">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zoom >= 5}
            onClick={() => setZoom(Math.min(5, zoom + 0.25))}
          >
            <Plus />
          </button>
          <i />
          <button type="button" aria-label="Fit item" onClick={fit}>
            <Scan />
          </button>
        </div>
      </div>
      {footer && (
        <div className="shopper-canvas-footer">
          <span className={active?.error ? 'warning' : undefined}>
            {active ? active.error || activeName + ' selected' : 'Select a layer to personalize.'}
          </span>
          <span>Changes stay in this preview.</span>
        </div>
      )}
    </section>
  )
}
