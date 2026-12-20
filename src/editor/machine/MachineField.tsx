import { useState } from 'react'
import { ActionIcon, Button, Menu, NumberInput, SegmentedControl } from '@mantine/core'
import { AlertCircle, CheckCircle2, Download, Ellipsis, Scan } from 'lucide-react'
import { Field } from '../../shared/Field'
import { boxPoint, corners } from '../../geometry/templateGeometry'
import { canJoin, fieldSchema, moveToSetup, type MarkingField, type checkField, type Setup } from './machine'
import type { Measured, Point } from '../../geometry/geometry'
import type { Surface } from '../../geometry/surface'
import { artworkSvg, download } from '../../project/files'

type Result = ReturnType<typeof checkField>
type Props = {
  field?: MarkingField
  result: Result
  editing: boolean
  toggle: () => void
}

export function MachineStatus({ field, result, editing, toggle }: Props) {
  const { fit } = result
  const Icon = fit === 'inside' ? CheckCircle2 : fit === 'outside' ? AlertCircle : Scan
  const label =
    fit === 'unknown'
      ? 'Machine fit unknown'
      : result.oversized?.size
        ? result.oversized.size === 1
          ? 'One layer too large'
          : result.oversized.size + ' layers too large'
        : result.separate
          ? result.setups.length + ' setups'
          : result.setups && fit === 'outside'
            ? 'Check setup size'
            : fit === 'outside'
              ? 'Outside marking field'
              : 'Fits in one setup'
  return (
    <div className="machine-status" data-fit={fit}>
      <span role="status">
        <Icon />
        {label}
      </span>
      <Button size="compact-xs" variant="subtle" aria-expanded={editing} onClick={toggle}>
        {editing ? 'Done' : field ? 'Edit field' : 'Set up'}
      </Button>
    </div>
  )
}

function SetupList({
  field,
  result,
  change,
  measured,
  selected,
  select,
  surface,
}: {
  field: MarkingField
  result: Result
  change: (field: MarkingField) => void
  measured: Measured[]
  selected: string
  select: (id: string) => void
  surface: Surface
}) {
  const setups = result.setups ?? []
  const assigned = new Set(setups.flatMap((s) => s.layers.map((m) => m.layer.id)))
  const remaining = measured.filter((m) => !assigned.has(m.layer.id))
  const size = (box: Setup['bounds']) => +box.width.toFixed(3) + ' × ' + +box.height.toFixed(3) + ' mm'
  function row(m: Measured, setup?: Setup) {
    const { layer, bounds } = m
    const name = layer.type === 'text' ? layer.text || 'Empty caption' : layer.name
    const issue = result.oversized?.has(layer.id) ? 'Too large' : !m.valid || !setup ? 'Check artwork' : ''
    return (
      <div key={layer.id} className="setup-layer" data-selected={selected === layer.id}>
        <button type="button" aria-pressed={selected === layer.id} onClick={() => select(layer.id)}>
          <strong>{name}</strong>
          {issue && <span className="warning">{issue}</span>}
          {bounds && <small>{size(bounds)}</small>}
        </button>
        {setup && bounds && (
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon size="sm" variant="subtle" color="gray" aria-label={'Options for ' + name}>
                <Ellipsis />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label>Move to</Menu.Label>
              {setups.map(
                (target, i) =>
                  target !== setup && (
                    <Menu.Item
                      key={i}
                      disabled={!canJoin(field, target, bounds)}
                      onClick={() => change({ ...field, groups: moveToSetup(setups, layer.id, i) })}
                    >
                      Setup {i + 1}
                    </Menu.Item>
                  ),
              )}
              <Menu.Item
                disabled={setup.layers.length === 1}
                onClick={() => change({ ...field, groups: moveToSetup(setups, layer.id, setups.length) })}
              >
                New setup
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item
                leftSection={<Download />}
                disabled={!!issue || surface.boundary === null}
                onClick={() =>
                  download(
                    'engraving-' + (measured.findIndex((a) => a.layer.id === layer.id) + 1) + '.svg',
                    'image/svg+xml',
                    artworkSvg([m], surface),
                  )
                }
              >
                Download layer SVG
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
      </div>
    )
  }
  return (
    <>
      {field.groups && (
        <div className="setup-heading">
          <strong>Manual groups</strong>
          <Button size="compact-xs" variant="subtle" onClick={() => change({ ...field, groups: undefined })}>
            Regroup automatically
          </Button>
        </div>
      )}
      {setups.map((setup, i) => {
        const { layers, bounds, fits } = setup
        const usable =
          fits && !setup.missing?.length && layers.every((m) => m.valid) && surface.boundary !== null
        return (
          <section className="setup-group" key={i}>
            <div className="setup-heading">
              <strong>
                <span>{i + 1}</span>Setup {i + 1}
              </strong>
              <Button
                size="compact-xs"
                variant="light"
                leftSection={<Download />}
                disabled={!usable}
                aria-label={'Export SVG for setup ' + (i + 1)}
                onClick={() =>
                  download('setup-' + (i + 1) + '.svg', 'image/svg+xml', artworkSvg(layers, surface))
                }
              >
                SVG
              </Button>
            </div>
            <p>
              {layers.length > 1 && size(bounds) + ' · '}Center ({+bounds.center.x.toFixed(2)},{' '}
              {+bounds.center.y.toFixed(2)}) mm
            </p>
            {!!setup.missing?.length && (
              <p className="warning">Fix the unfinished artwork in this setup before exporting.</p>
            )}
            {!fits && (
              <p className="warning">
                {layers.some((m) => result.oversized?.has(m.layer.id))
                  ? 'Resize the oversized artwork to fit the field.'
                  : 'This group exceeds the field. Move a layer to a new setup or regroup.'}
              </p>
            )}
            {layers.map((m) => row(m, setup))}
          </section>
        )
      })}
      {remaining.length > 0 && (
        <section className="setup-group">
          <div className="setup-heading">
            <strong>Unassigned</strong>
          </div>
          {remaining.map((m) => row(m))}
        </section>
      )}
      {setups.length > 0 && (
        <p className="curve-help">
          Use the layer menu to change groups. Each setup SVG keeps the original item coordinates.
        </p>
      )}
    </>
  )
}

export function MachineSettings({
  field,
  result,
  change,
  measured,
  selected,
  select,
  surface,
}: {
  field?: MarkingField
  result: Result
  change: (field?: MarkingField) => void
  measured: Measured[]
  selected: string
  select: (id: string) => void
  surface: Surface
}) {
  const [width, setWidth] = useState<number | string>('')
  const [height, setHeight] = useState<number | string>('')
  const box = result.box
  const center = { x: box?.center.x ?? 0, y: box?.center.y ?? 0 }
  const input = fieldSchema.safeParse({ width, height, ...center, mode: 'perLayer' })
  const perLayer = field?.mode === 'perLayer'
  return (
    <div className="machine-settings">
      <h2>Laser marking field</h2>
      {field && (
        <SegmentedControl
          fullWidth
          size="xs"
          mb="xs"
          value={field.mode ?? 'fixed'}
          data={[
            { value: 'perLayer', label: 'Movable field' },
            { value: 'fixed', label: 'Fixed setup' },
          ]}
          onChange={(mode) => change({ ...field, mode: mode === 'perLayer' ? mode : 'fixed' })}
        />
      )}
      <p>
        {!field
          ? 'Enter the marking size to group artwork into setups. For a fixed setup, draw a rectangle on the item.'
          : perLayer
            ? 'Layers that fit together share a setup. Reposition the item between setups.'
            : 'All layers must fit this rectangle together. Drag it to match the fixture or enter its center from the item origin.'}
      </p>
      {field ? (
        <>
          <div className="fields">
            <Field
              label="Field width"
              value={field.width}
              min={0.01}
              change={(width) => change({ ...field, width })}
              commitOnBlur
            />
            <Field
              label="Field height"
              value={field.height}
              min={0.01}
              change={(height) => change({ ...field, height })}
              commitOnBlur
            />
            {!perLayer && (
              <>
                <Field
                  label="Center X"
                  value={field.x}
                  change={(x) => change({ ...field, x })}
                  commitOnBlur
                />
                <Field
                  label="Center Y"
                  value={field.y}
                  change={(y) => change({ ...field, y })}
                  commitOnBlur
                />
              </>
            )}
          </div>
          {perLayer ? (
            <SetupList {...{ field, result, change, measured, selected, select, surface }} />
          ) : (
            <Button
              fullWidth
              size="xs"
              variant="default"
              disabled={!box}
              onClick={() => change({ ...field, ...center })}
            >
              Center on artwork
            </Button>
          )}
          <Button fullWidth size="xs" mt="xs" variant="subtle" color="red" onClick={() => change()}>
            Remove field
          </Button>
        </>
      ) : (
        <>
          <div className="fields">
            <NumberInput
              label="Field width"
              suffix=" mm"
              min={0.01}
              max={10000}
              decimalScale={2}
              value={width}
              onChange={setWidth}
            />
            <NumberInput
              label="Field height"
              suffix=" mm"
              min={0.01}
              max={10000}
              decimalScale={2}
              value={height}
              onChange={setHeight}
            />
          </div>
          <Button
            fullWidth
            size="xs"
            disabled={!input.success}
            onClick={() => input.success && change(input.data)}
          >
            Add field
          </Button>
        </>
      )}
      {!perLayer && box && (
        <p className="machine-size">
          Artwork spans {+box.width.toFixed(2)} × {+box.height.toFixed(2)} mm.
        </p>
      )}
      {!perLayer && result.fit === 'outside' && (
        <p className="warning">
          {result.exceeds
            ? 'The artwork is larger than this field. Check the setup before using the exported files.'
            : 'The artwork fits if you adjust its position or the fixture.'}
        </p>
      )}
      <p className="curve-help">
        This check covers laser reach only. Verify clearance for the item and fixture separately.
      </p>
    </div>
  )
}

export function MachineOverlay({
  field,
  unit,
  editing,
  number,
  label,
  active = true,
  warning,
}: {
  field: MarkingField
  unit: number
  editing: boolean
  number?: number
  label?: Point
  active?: boolean
  warning?: boolean
}) {
  const { x, y, width, height } = field
  const rect = { x: x - width / 2, y: y - height / 2, width, height }
  return (
    <g data-machine="" data-setup={number} pointerEvents={editing ? 'auto' : 'none'} fill="none">
      <rect {...rect} stroke="#301f52" strokeWidth={3 * unit} strokeDasharray={6 * unit} />
      <rect
        {...rect}
        stroke={warning ? '#ffad79' : '#d3b1ff'}
        strokeWidth={(active ? 2 : 1.2) * unit}
        strokeDasharray={6 * unit}
      />
      {label && (
        <g pointerEvents="none" transform={`translate(${label.x} ${label.y}) scale(${unit})`}>
          <rect
            x="-1"
            y="-27"
            width="23"
            height="21"
            rx="5"
            stroke="white"
            fill={warning ? '#ad401d' : '#6a40a3'}
          />
          <text x="10.5" y="-12" textAnchor="middle" fill="white" fontSize="12" fontWeight="600">
            {number}
          </text>
        </g>
      )}
      {editing && (
        <>
          {field.mode !== 'perLayer' && (
            <rect {...rect} fill="#b68aff12" stroke="transparent" strokeWidth={9 * unit} cursor="move">
              <title>Move marking field</title>
            </rect>
          )}
          {corners.map((id) => {
            const p = boxPoint(field, id)
            return (
              <g key={id} data-grip={id} transform={`translate(${p.x} ${p.y}) scale(${unit})`}>
                <title>Resize marking field</title>
                <circle r="10" fill="transparent" />
                <rect
                  x="-4"
                  y="-4"
                  width="8"
                  height="8"
                  fill="white"
                  rx="1"
                  stroke="#7641b8"
                  strokeWidth="2"
                />
              </g>
            )
          })}
        </>
      )}
    </g>
  )
}
