import { Minus, Plus, Scan, Hand, MousePointer2 } from 'lucide-react'
import type { Surface } from '../../geometry/surface'
import { TemplateOverlay, TemplateReadout } from '../template/TemplateOverlay'
import type { TemplateTools } from '../template/useTemplateTools'
import photo from '../../../references/chainring/example.svg'
import { penPath, type Measured, type Point, type Transform } from '../../geometry/geometry'
import type { usePen } from '../artwork/ink'
import type { MarkingField, Setup } from '../machine/machine'
import { MachineOverlay } from '../machine/MachineField'
import { GuideLines, Rulers } from './Guides'
import type { Alignment, Guide } from '../../geometry/alignment'
import { SelectionHandles } from './SelectionHandles'
import { useCanvasViewport } from './useCanvasViewport'
import { useCanvasGestures } from './useCanvasGestures'

export type CanvasProps = {
  surface: Surface
  tools: TemplateTools['canvas']
  area: string
  measured: Measured[]
  selected: string
  templateMode: boolean
  preview: boolean
  drawing: boolean
  guides: boolean
  alignment: Alignment
  lines: Guide[]
  changeGuides: (lines: Guide[]) => void
  pen: ReturnType<typeof usePen>
  strokeWidth: number
  field?: MarkingField
  setups?: Setup[]
  editingField: boolean
  onField: (next: MarkingField | undefined, done: boolean) => void
  select: (id: string) => void
  onTransform: (p: Transform | null, commit: boolean) => void
}

export function Canvas(props: CanvasProps) {
  const { area, measured, selected, templateMode, preview, drawing, guides, pen, strokeWidth } = props
  const { surface, tools, field, editingField, alignment, lines } = props
  const viewport = useCanvasViewport(
    surface,
    !preview && alignment.rulers,
    templateMode && !!tools.draft,
    editingField,
  )
  const { item, view, viewBox, focus, stageRef, zoom, setZoom, pan, setPan, fit } = viewport
  const { width, height, offset, points: holes, diameter } = item
  const { start, unit, inset } = view
  const { controls, hand, hits, moving, display, draft, polygon, cursor } = useCanvasGestures(props, viewport)
  const replacingArea = polygon && polygon.exclusion === undefined && polygon.points.length > 0
  const showGuides = !preview && (guides || drawing || templateMode)
  const active = measured.find((m) => m.layer.id === selected)
  const setups = props.setups ?? []
  const selectedSetup = setups.find((s) => s.layers.some((m) => m.layer.id === selected))
  // Keep the numbers legible when manually separated setups overlap.
  const labels: Point[] = []
  function labelPosition(box: Setup['bounds'], size: MarkingField) {
    const top = start.y + inset * unit
    const left = start.x + inset * unit
    if (box.center.x + size.width / 2 < left || box.center.y + size.height / 2 < top) return
    const label = {
      x: Math.max(box.center.x - size.width / 2, left + 3 * unit),
      y: Math.max(box.center.y - size.height / 2, top + 29 * unit),
    }
    const near = labels.filter((p) => Math.abs(p.y - label.y) < 23 * unit).sort((a, b) => a.x - b.x)
    for (const p of near) if (Math.abs(p.x - label.x) < 25 * unit) label.x = p.x + 26 * unit
    labels.push(label)
    return label
  }

  return (
    <section className="work">
      <div className="stage" ref={stageRef}>
        <svg
          className={
            drawing || ((draft || (editingField && !field)) && !pan) ? 'drawing' : hand ? 'hand' : 'selecting'
          }
          aria-label="Engraving canvas"
          data-redraw={
            templateMode && surface.boundary && surface.boundary.kind !== 'Polygon' && !pan ? true : undefined
          }
          viewBox={viewBox}
          {...controls}
        >
          <defs>
            <pattern id="overflow" patternUnits="userSpaceOnUse" width="1.5" height="1.5">
              <rect width="1.5" height="1.5" fill="#d94221" />
              <path d="M0 1.5L1.5 0" stroke="#ffd8b6" strokeWidth=".55" />
            </pattern>
            <mask id="excess" maskUnits="userSpaceOnUse" x="-10000" y="-10000" width="20000" height="20000">
              <rect x="-10000" y="-10000" width="20000" height="20000" fill="white" />
              <path d={area} fill="black" />
            </mask>
            <filter id="etched" colorInterpolationFilters="sRGB" x="-10%" y="-10%" width="120%" height="120%">
              <feTurbulence type="fractalNoise" baseFrequency=".8 3.2" numOctaves="2" seed="12" />
              <feColorMatrix type="matrix" values=".6 0 0 0 .56  .6 0 0 0 .56  .6 0 0 0 .56  0 0 0 0 1" />
              <feBlend in2="SourceGraphic" mode="multiply" />
              <feComposite in2="SourceAlpha" operator="in" />
            </filter>
          </defs>
          <image href={surface.photo?.src ?? photo} x={offset.x} y={offset.y} width={width} height={height} />
          {showGuides && (
            <g pointerEvents="none">
              {!replacingArea && (
                <path d={area} fill="#60afff" fillOpacity=".095" stroke="#64b1fa" strokeWidth={1.2 * unit} />
              )}
              {templateMode && diameter && (
                <circle
                  r={diameter / 2}
                  fill="none"
                  stroke="#4991ce"
                  strokeWidth={unit}
                  strokeDasharray={4 * unit}
                />
              )}
              {templateMode && holes.length === 2 && (
                <line
                  x1={holes[0].x}
                  x2={holes[1].x}
                  y1={holes[0].y}
                  y2={holes[1].y}
                  stroke="#3183ce"
                  strokeWidth={unit}
                />
              )}
              {holes.map((p, i) => (
                <g key={i} data-hole={i} transform={`translate(${p.x} ${p.y}) scale(${unit * 3})`}>
                  <circle r="1.25" fill="white" stroke="#4285bd" strokeWidth=".4" />
                  <circle r=".45" fill="#246fae" />
                </g>
              ))}
              <path
                data-origin=""
                d="M-2.6 0H2.6 M0 -2.6V2.6"
                stroke="#347ab2"
                strokeWidth=".42"
                transform={`scale(${unit * 3})`}
              />
            </g>
          )}
          {display.length > 0 && (
            <GuideLines
              view={view}
              lines={display}
              hits={hits}
              editing={moving?.outside ? undefined : moving?.index}
              interactive={!hand && !drawing && !editingField && !templateMode}
            />
          )}
          {templateMode && <TemplateOverlay tools={tools} unit={unit} cursor={cursor} />}
          {!templateMode && (
            <g filter={preview ? 'url(#etched)' : undefined}>
              {measured.map(({ layer, paths, outside }) => (
                <g key={layer.id} data-layer={layer.id} fill={layer.color}>
                  {paths.map((d, i) => (
                    <path key={i} d={d} />
                  ))}
                  {!preview &&
                    outside.map((d, i) => (
                      <path key={'o' + i} data-crossing="" d={d} fill="url(#overflow)" />
                    ))}
                </g>
              ))}
              {drawing &&
                pen.lines.map((line, i) => (
                  <g key={i}>
                    <path d={penPath(line, strokeWidth)} fill="white" />
                    <path d={penPath(line, strokeWidth)} fill="url(#overflow)" mask="url(#excess)" />
                  </g>
                ))}
            </g>
          )}
          {field &&
            showGuides &&
            !templateMode &&
            (field.mode === 'perLayer' ? (
              <>
                {setups.map((setup, i) => (
                  <MachineOverlay
                    key={i}
                    number={i + 1}
                    unit={unit}
                    label={labelPosition(setup.bounds, field)}
                    field={{ ...field, x: setup.bounds.center.x, y: setup.bounds.center.y }}
                    active={setup === selectedSetup}
                    warning={!setup.fits}
                    editing={editingField && !hand && setup === selectedSetup}
                  />
                ))}
                {!selectedSetup && active?.bounds && (
                  <MachineOverlay
                    unit={unit}
                    warning
                    field={{ ...field, x: active.bounds.center.x, y: active.bounds.center.y }}
                    editing={editingField && !hand}
                  />
                )}
              </>
            ) : (
              <MachineOverlay field={field} unit={unit} editing={editingField && !hand} />
            ))}
          {active && !templateMode && !hand && !drawing && !editingField && (
            <SelectionHandles measured={active} unit={unit} />
          )}
          {inset > 0 && (
            <Rulers
              view={view}
              lines={display}
              bounds={drawing || editingField ? undefined : active?.bounds}
            />
          )}
        </svg>
        {moving && (
          <output
            className="drag-measurement"
            style={{
              left: Math.max(65, Math.min(view.width - 65, moving.point.x)),
              top: Math.max(45, Math.min(view.height - 22, moving.point.y - 30)),
            }}
          >
            {moving.outside
              ? lines[moving.index]
                ? 'Remove guide'
                : 'Drag onto item'
              : moving.line.axis.toUpperCase() + ' ' + moving.line.position.toFixed(2) + ' mm'}
          </output>
        )}
        {templateMode && tools.gesture.preview && (
          <TemplateReadout tools={tools} unit={unit} origin={focus} />
        )}
      </div>
      <div className="viewport">
        {!drawing && !preview && (
          <>
            <button
              aria-label={draft ? 'Draw shape' : templateMode ? 'Select shape' : 'Select artwork'}
              aria-pressed={!pan}
              onClick={() => setPan(false)}
            >
              <MousePointer2 />
            </button>
            <button aria-label="Pan view" aria-pressed={pan} onClick={() => setPan(true)}>
              <Hand />
            </button>
            <i />
          </>
        )}
        <button
          aria-label="Zoom out"
          disabled={zoom <= 0.5}
          onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
        >
          <Minus />
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button aria-label="Zoom in" disabled={zoom >= 5} onClick={() => setZoom(Math.min(5, zoom + 0.25))}>
          <Plus />
        </button>
        <i />
        <button aria-label="Fit item" onClick={fit}>
          <Scan />
        </button>
      </div>
    </section>
  )
}
