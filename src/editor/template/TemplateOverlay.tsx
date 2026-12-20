import { polar, sectorPath, type Point } from '../../geometry/geometry'
import { areaSize, shapePath, type Shape } from '../../geometry/surface'
import { boxPoint, corners, sides } from '../../geometry/templateGeometry'
import type { TemplateTools } from './useTemplateTools'

type Tools = TemplateTools['canvas']
type Grip = { id: string; p: Point; title: string }

function pointList(points: Point[]) {
  return points.map((p) => p.x + ',' + p.y).join(' ')
}

function shapeGrips(shape: Shape, unit: number): Grip[] {
  if (shape.kind === 'Polygon')
    return shape.points.map((p, i) => ({ p, id: String(i), title: 'Move corner ' + (i + 1) }))
  const box = areaSize(shape)
  const handles =
    shape.kind === 'Circle' || shape.kind === 'Ellipse'
      ? sides
      : Math.min(box.width, box.height) > 40 * unit
        ? [...corners, ...sides]
        : corners
  return handles.map((id) => ({ id, p: boxPoint(box, id), title: 'Resize ' + shape.kind.toLowerCase() }))
}

function sectorGrips({ sector }: Tools): Grip[] {
  const { angle, inner, outer, sweep } = sector
  const mid = (outer + inner) / 2
  return [
    { id: 'inner', p: polar(inner, angle), title: 'Inner radius' },
    { id: 'outer', p: polar(outer, angle), title: 'Outer radius' },
    { id: 'start', p: polar(mid, angle - sweep / 2), title: 'Start angle' },
    { id: 'end', p: polar(mid, angle + sweep / 2), title: 'End angle' },
  ]
}

export function TemplateOverlay({ tools, unit, cursor }: { tools: Tools; unit: number; cursor?: Point }) {
  const { active, surface, sector, draft, gesture } = tools
  const { boundary, exclusions } = surface
  const editing = !draft || !!gesture.preview
  const index = draft && gesture.preview ? (draft.exclusion ?? -1) : active
  const shape = index === -1 ? boundary : exclusions[index]
  const grips = !editing || shape === null ? [] : shape ? shapeGrips(shape, unit) : sectorGrips(tools)
  const color = index < 0 ? '#217bbb' : '#cc4e20'
  const outline =
    boundary === null ? '' : boundary ? shapePath(boundary).pathData : sectorPath(sector).pathData
  const center = shape && areaSize(shape)
  const vertices = draft?.points ?? []
  const polygon = draft?.mode === 'Polygon'
  const exclusion = draft?.exclusion !== undefined
  const stroke = polygon ? (exclusion ? '#ff8b55' : '#62baff') : '#1b9e91'
  const preview = cursor ? [...vertices, cursor] : vertices
  const closingEdge = preview.slice(Math.max(0, vertices.length - 1))
  if (preview.length >= 3) closingEdge.push(vertices[0])
  return (
    <>
      <g pointerEvents={draft ? 'none' : 'auto'}>
        {outline && !(polygon && !exclusion && vertices.length) && (
          <path
            data-region="-1"
            d={outline}
            fill="transparent"
            stroke="#62baff"
            strokeWidth={unit}
            strokeDasharray={surface.clearance ? 4 * unit : undefined}
          >
            <title>{boundary ? 'Drag to move the engraving area' : 'Drag to rotate the sector'}</title>
          </path>
        )}
        {exclusions.map((hole, i) => (
          <path
            key={i}
            data-region={i}
            data-exclusion={i}
            d={shapePath(hole).pathData}
            fill="#f973363a"
            stroke={index === i ? '#ff8b55' : '#dd572a'}
            strokeWidth={unit * (index === i ? 2 : 1.4)}
          >
            <title>Drag to move exclusion {i + 1}</title>
          </path>
        ))}
        {center && editing && (
          <path
            pointerEvents="none"
            transform={`translate(${center.x} ${center.y}) scale(${unit})`}
            d="M-5 0H5 M0 -5V5"
            stroke={index < 0 ? '#62baff' : '#ff9468'}
            strokeWidth={1.5}
          />
        )}
        {grips.map(({ id, p, title }) => (
          <g
            key={id}
            data-region={index}
            data-grip={id}
            transform={`translate(${p.x} ${p.y}) scale(${unit})`}
          >
            <title>{title}</title>
            <circle r="8" fill="transparent" />
            {tools.corner && Number(id) === tools.corner.index ? (
              <circle r="6" fill={color} stroke="#fff" strokeWidth="2" />
            ) : (
              <rect
                x="-4"
                y="-4"
                width="8"
                height="8"
                rx="1.5"
                stroke={color}
                strokeWidth="1.5"
                fill="#fff"
              />
            )}
          </g>
        ))}
        {editing && center && shape.kind !== 'Polygon' && (
          <circle
            data-region={index}
            cx={center.x}
            cy={center.y}
            r={Math.min(6 * unit, center.width * 0.28, center.height * 0.28)}
            fill="transparent"
          />
        )}
      </g>
      <g pointerEvents="none" stroke={stroke} strokeWidth={2 * unit} fill="none" strokeLinejoin="round">
        {polygon && preview.length >= 3 && (
          <polygon
            points={pointList(preview)}
            stroke="none"
            fill={exclusion ? '#f97336' : '#60afff'}
            fillOpacity={exclusion ? 0.28 : 0.2}
          />
        )}
        {vertices.length > 1 && <polyline points={pointList(vertices)} />}
        {polygon && closingEdge.length > 1 && (
          <polyline points={pointList(closingEdge)} strokeDasharray={4 * unit} />
        )}
      </g>
      {vertices.map((p, i) => (
        <circle
          key={i}
          data-grip={i}
          cx={p.x}
          cy={p.y}
          r={6 * unit}
          stroke={stroke}
          strokeWidth={2 * unit}
          fill="white"
        >
          <title>Drag to move point {i + 1}</title>
        </circle>
      ))}
    </>
  )
}

export function TemplateReadout({ tools, unit, origin }: { tools: Tools; unit: number; origin: Point }) {
  const { active, surface, sector, draft } = tools
  const index = draft ? (draft.exclusion ?? -1) : active
  const shape = index < 0 ? surface.boundary : surface.exclusions[index]
  const box = shape && areaSize(shape)
  const vertex =
    tools.corner && shape?.kind === 'Polygon' && !tools.gesture.movingBody
      ? shape.points[tools.corner.index]
      : undefined
  const anchor = vertex ?? box ?? polar(sector.outer, sector.angle)
  const x = (anchor.x - origin.x) / unit
  const y = ((box?.y ?? anchor.y) - origin.y) / unit
  const edge = (box?.height ?? 0) / (2 * unit) + 40
  const coordinate = (n: number) => (Math.abs(n) < 0.005 ? '0.00' : n.toFixed(2))
  const label =
    shape?.kind === 'Polygon'
      ? vertex && tools.corner
        ? 'Corner ' + (tools.corner.index + 1)
        : 'Polygon center'
      : box
        ? (shape.kind === 'Circle' ? 'Ø ' : box.width.toFixed(2) + ' × ') + box.height.toFixed(2) + ' mm'
        : sector.inner.toFixed(2) + ' – ' + sector.outer.toFixed(2) + ' mm'
  return (
    <output
      className="drag-measurement"
      style={{
        left: `clamp(90px, calc(50% + ${x}px), 100% - 90px)`,
        top: `clamp(34px, calc(50% + ${y + (y < 0 ? edge : -edge)}px), 100% - 34px)`,
      }}
    >
      <strong>{label}</strong>
      <span>
        {box
          ? 'X ' + coordinate(anchor.x) + '   Y ' + coordinate(anchor.y) + ' mm'
          : 'Rotation ' + sector.angle.toFixed(1) + '°   Sweep ' + sector.sweep.toFixed(1) + '°'}
      </span>
    </output>
  )
}
