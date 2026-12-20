import { useState } from 'react'
import { ActionIcon, Button, Checkbox, NumberInput, Popover, SegmentedControl } from '@mantine/core'
import { Plus, Ruler, X } from 'lucide-react'
import { Field } from '../../shared/Field'
import { rulerTicks, type Alignment, type Guide } from '../../geometry/alignment'
import type { Measured, Point } from '../../geometry/geometry'

export function GuideSettings({
  options,
  setOptions,
  lines,
  change,
}: {
  options: Alignment
  setOptions: (options: Alignment) => void
  lines: Guide[]
  change: (lines: Guide[]) => void
}) {
  const [axis, setAxis] = useState<Guide['axis']>('x')
  const [value, setValue] = useState<string | number>(0)
  const valid =
    typeof value === 'number' &&
    Math.abs(value) <= 10000 &&
    !lines.some((g) => g.axis === axis && g.position === value)
  function add() {
    if (!valid) return
    change([...lines, { axis, position: value }])
  }
  return (
    <Popover position="bottom-end" width={286} shadow="md" withArrow>
      <Popover.Target>
        <Button variant="default" size="xs" aria-label="Rulers and guides" leftSection={<Ruler />}>
          Guides
        </Button>
      </Popover.Target>
      <Popover.Dropdown className="guide-settings">
        <h2>Rulers and guides</h2>
        <Checkbox
          size="xs"
          label="Show rulers"
          checked={options.rulers}
          onChange={(e) => setOptions({ ...options, rulers: e.currentTarget.checked })}
        />
        <Checkbox
          size="xs"
          label="Show guides"
          checked={options.visible}
          onChange={(e) => setOptions({ ...options, visible: e.currentTarget.checked })}
        />
        <Checkbox
          size="xs"
          label="Snap artwork to guides"
          checked={options.snap}
          disabled={!options.visible}
          onChange={(e) => setOptions({ ...options, snap: e.currentTarget.checked })}
        />
        <p>Drag from a ruler to add a guide. Drag it back to remove it. Hold Alt to skip snapping.</p>
        <SegmentedControl
          size="xs"
          fullWidth
          value={axis}
          onChange={(v) => setAxis(v === 'x' ? 'x' : 'y')}
          data={[
            { value: 'x', label: 'Vertical · X' },
            { value: 'y', label: 'Horizontal · Y' },
          ]}
        />
        <div className="guide-row">
          <NumberInput
            size="xs"
            aria-label="New guide position"
            value={value}
            onChange={setValue}
            min={-10000}
            max={10000}
            step={0.1}
            decimalScale={2}
            suffix=" mm"
            onKeyDown={(e) => {
              if (e.key === 'Enter') add()
            }}
          />
          <Button size="xs" leftSection={<Plus />} disabled={!valid} onClick={add}>
            Add guide
          </Button>
        </div>
        {lines.length > 0 && (
          <>
            <div className="guide-list">
              {lines.map(({ axis, position }, i) => (
                <div key={i} className="guide-row">
                  <Field
                    label={axis.toUpperCase() + ' guide ' + (i + 1)}
                    value={position}
                    commitOnBlur
                    change={(n) => change(lines.map((g, j) => (i === j ? { ...g, position: n } : g)))}
                  />
                  <ActionIcon
                    size="sm"
                    color="gray"
                    variant="subtle"
                    aria-label={'Remove guide ' + (i + 1)}
                    onClick={() => change(lines.filter((_, j) => j !== i))}
                  >
                    <X />
                  </ActionIcon>
                </div>
              ))}
            </div>
            <Button variant="subtle" color="red" size="compact-xs" onClick={() => change([])}>
              Clear guides
            </Button>
          </>
        )}
      </Popover.Dropdown>
    </Popover>
  )
}

export const rulerSize = 24
type View = { start: Point; width: number; height: number; unit: number }

export function Rulers({ view, lines, bounds }: { view: View; lines: Guide[]; bounds?: Measured['bounds'] }) {
  const { start, width, height, unit } = view
  function band(axis: 'x' | 'y', length: number) {
    const horizontal = axis === 'x'
    const ticks = rulerTicks(start[axis], length, unit)
    return (
      <g data-ruler={axis} style={{ cursor: horizontal ? 'ns-resize' : 'ew-resize' }}>
        <title>Drag to add a {horizontal ? 'horizontal' : 'vertical'} guide</title>
        <rect
          width={horizontal ? length : rulerSize}
          height={horizontal ? rulerSize : length}
          fill="#f7f9fa"
          stroke="#d3dce2"
        />
        <g transform={horizontal ? undefined : 'matrix(0 1 1 0 0 0)'} pointerEvents="none">
          {bounds && (
            <rect
              x={((horizontal ? bounds.left : bounds.top) - start[axis]) / unit}
              width={(horizontal ? bounds.width : bounds.height) / unit}
              height={rulerSize}
              fill="#dbeeff"
            />
          )}
          <path
            stroke="#8193a1"
            shapeRendering="crispEdges"
            d={ticks.map((t) => 'M' + t.pixel + ' ' + rulerSize + 'v-' + t.length).join(' ')}
          />
          {ticks
            .filter((t) => t.length === 9)
            .map((t) => (
              <text
                key={t.pixel}
                x={t.pixel}
                y="11"
                transform={horizontal ? undefined : `translate(${2 * t.pixel} 0) scale(-1 1)`}
                textAnchor="middle"
                fill={t.value === 0 ? '#145fa5' : '#485d6d'}
                fontSize="10"
                fontWeight={t.value === 0 ? 700 : 500}
              >
                {t.value}
              </text>
            ))}
          {lines.map(
            (g, i) =>
              g.axis === axis && (
                <path
                  key={i}
                  fill="#00869a"
                  data-marker={i}
                  pointerEvents="all"
                  style={{ cursor: horizontal ? 'ew-resize' : 'ns-resize' }}
                  transform={`translate(${(g.position - start[axis]) / unit} ${rulerSize})`}
                  d="M0 0l-5 -7h10z"
                />
              ),
          )}
        </g>
      </g>
    )
  }
  return (
    <g transform={`translate(${start.x} ${start.y}) scale(${unit})`}>
      {band('x', width)}
      {band('y', height)}
      <rect width={rulerSize} height={rulerSize} fill="#eff3f6" stroke="#d3dce2" />
      <text x="12" y="15" fontSize="10" textAnchor="middle" fill="#445864">
        mm
      </text>
    </g>
  )
}

export function GuideLines({
  view,
  lines,
  hits,
  editing,
  interactive,
}: {
  view: View
  lines: Guide[]
  hits: number[]
  editing?: number
  interactive: boolean
}) {
  const { start, width, height, unit } = view
  return (
    <g transform={`translate(${start.x} ${start.y}) scale(${unit})`} pointerEvents="none">
      {lines.map(({ axis, position }, i) => {
        const vertical = axis === 'x'
        const pixel = (position - start[axis]) / unit
        const active = editing === i || hits.includes(i)
        const path = vertical ? 'M' + pixel + ' 0V' + height : 'M0 ' + pixel + 'H' + width
        return (
          <g key={i} data-guide={i}>
            <title>
              {axis.toUpperCase()} {position} mm
            </title>
            <path d={path} stroke={active ? '#ff398a' : '#00bad4'} strokeWidth={active ? 1.8 : 1} />
            {interactive && (
              <path
                d={path}
                stroke="transparent"
                strokeWidth="10"
                pointerEvents="stroke"
                style={{ cursor: vertical ? 'ew-resize' : 'ns-resize' }}
              />
            )}
          </g>
        )
      })}
    </g>
  )
}
