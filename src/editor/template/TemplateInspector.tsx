import { useEffect, useRef } from 'react'
import { Button, Menu, NumberInput, SegmentedControl } from '@mantine/core'
import { ChevronDown, Circle, Pentagon, Plus, RectangleHorizontal, X } from 'lucide-react'
import { Field } from '../../shared/Field'
import { ShapeFields } from './ShapeFields'
import type { TemplateTools } from './useTemplateTools'

type Props = { tools: TemplateTools['inspector'] }

function RingIcon() {
  return (
    <svg
      className="lucide"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 10a13 13 0 0 1 20 0l-5 5a6.6 6.6 0 0 0-10 0z" />
      <path d="M12 18v4m-2-2h4" />
    </svg>
  )
}

const shapes = [
  { mode: 'Rectangle', icon: RectangleHorizontal },
  { mode: 'Ellipse', icon: Circle },
  { mode: 'Circle', icon: Circle },
  { mode: 'Polygon', icon: Pentagon },
] as const

function Calibration({ tools }: Props) {
  const { surface, view, draft, method, chooseMethod, mm, setMm, start } = tools
  return (
    <>
      <details key={String(view.scaled)} className="calibration" open={!view.scaled}>
        <summary>
          <h2>Photo calibration</h2>
          <ChevronDown />
        </summary>
        <p>
          {view.scaled
            ? 'Mark new points to update the scale.'
            : 'Unscaled draft. Set a reference before export.'}
        </p>
        {surface.reference && (
          <p>
            {surface.reference.pixels.length === 4 ? 'Circle diameter' : 'Reference distance'} ·{' '}
            {surface.reference.mm} mm
          </p>
        )}
        <SegmentedControl
          fullWidth
          size="xs"
          mt="sm"
          data={[
            { value: 'Distance', label: 'Two points' },
            { value: 'Diameter', label: 'Four on circle' },
          ]}
          disabled={!!draft}
          value={method}
          onChange={chooseMethod}
        />
        <NumberInput
          mt="xs"
          label={method === 'Diameter' ? 'Circle diameter' : 'Known distance'}
          min={0.01}
          suffix=" mm"
          value={mm}
          onChange={setMm}
        />
        <Button
          fullWidth
          mt="sm"
          variant="default"
          size="xs"
          disabled={!!draft || !Number(mm)}
          onClick={() => start(method)}
        >
          Mark reference points
        </Button>
      </details>
      {view.scaled && <p>{view.calibration.estimatedMmPerPixel.toPrecision(5)} mm/px</p>}
    </>
  )
}

function SectorFields({ tools }: Props) {
  const { sector, draft, start, changeSector, resetSector } = tools
  return (
    <>
      <div className="fields">
        <Field
          label="Inner radius"
          value={sector.inner}
          min={0.1}
          max={sector.outer - 0.1}
          change={(inner) => changeSector({ inner })}
        />
        <Field
          label="Outer radius"
          value={sector.outer}
          min={sector.inner + 0.1}
          max={10000}
          change={(outer) => changeSector({ outer })}
        />
        <Field
          label="Rotation"
          value={sector.angle}
          min={-180}
          max={180}
          suffix="°"
          change={(angle) => changeSector({ angle })}
        />
        <Field
          label="Sweep"
          value={sector.sweep}
          min={1}
          max={360}
          suffix="°"
          change={(sweep) => changeSector({ sweep })}
        />
      </div>
      <div className="draft-actions">
        <Button variant="default" size="xs" disabled={!!draft} onClick={() => start('Sector')}>
          Draw ring sector
        </Button>
        <Button variant="subtle" size="xs" disabled={!!draft} onClick={resetSector}>
          Reset sector
        </Button>
      </div>
    </>
  )
}

function EngravingArea({ tools }: Props) {
  const {
    surface: { boundary },
    draft,
    selectedKind,
    selectShape,
    drawingPolygon,
    corner,
    active,
    changeBoundary,
    start,
    select,
  } = tools
  return (
    <>
      <h2>Engraving area</h2>
      <div className="area-shapes" role="group" aria-label="Area shape">
        {[...shapes, { mode: 'Ring sector' as const, icon: RingIcon }].map(({ mode, icon: Icon }) => (
          <button
            key={mode}
            disabled={!!draft}
            aria-pressed={selectedKind === mode}
            onClick={() => selectShape(mode)}
          >
            <Icon />
            {mode}
          </button>
        ))}
      </div>
      <fieldset className="shape-fields" disabled={!!draft}>
        {drawingPolygon ? (
          <p>Double-click to finish or choose Apply.</p>
        ) : boundary === undefined ? (
          <SectorFields tools={tools} />
        ) : boundary ? (
          <>
            <ShapeFields shape={boundary} corner={active < 0 ? corner : undefined} change={changeBoundary} />
            <div className="draft-actions">
              <Button size="xs" variant="default" onClick={() => start(boundary.kind)}>
                Draw {boundary.kind.toLowerCase()}
              </Button>
              {active >= 0 && (
                <Button size="xs" variant="subtle" onClick={() => select(-1)}>
                  Select area
                </Button>
              )}
            </div>
          </>
        ) : (
          <p>Choose the shape of the engraving area.</p>
        )}
      </fieldset>
    </>
  )
}

function Exclusions({ tools }: Props) {
  const {
    surface,
    view,
    draft,
    start,
    active,
    select,
    corner,
    removeExclusion,
    changeExclusion,
    centerOnReference,
    changeClearance,
  } = tools
  const { exclusions } = surface
  const activeRow = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active >= 0) activeRow.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <>
      <h2>Exclusions and clearance</h2>
      <Menu position="bottom-start" width="target" shadow="sm">
        <Menu.Target>
          <Button fullWidth size="xs" variant="default" disabled={!!draft} leftSection={<Plus />}>
            Add exclusion
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {shapes.map(({ mode, icon: Icon }) => (
            <Menu.Item key={mode} leftSection={<Icon />} onClick={() => start(mode, exclusions.length)}>
              {mode}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
      <fieldset className="shape-fields" disabled={!!draft}>
        {exclusions.map((shape, i) => (
          <div
            key={i}
            ref={i === active ? activeRow : null}
            className="exclusion"
            data-selected={active === i}
          >
            <div className="cutout">
              <button
                className="edit-shape"
                aria-expanded={active === i}
                onClick={() => select(active === i ? -1 : i)}
              >
                <ChevronDown />
                {i + 1}. {shape.kind}
              </button>
              <button aria-label={'Remove exclusion ' + (i + 1)} onClick={() => removeExclusion(i)}>
                <X />
              </button>
            </div>
            {active === i && (
              <>
                <ShapeFields
                  shape={shape}
                  exclusion
                  corner={corner}
                  change={(next) => changeExclusion(i, next)}
                />
                {view.points.length > 0 && (
                  <Button size="xs" variant="subtle" fullWidth onClick={() => centerOnReference(i)}>
                    Center on nearest reference
                  </Button>
                )}
              </>
            )}
          </div>
        ))}
        <div className="clearance">
          <Field
            label="Edge clearance"
            value={surface.clearance}
            min={0}
            max={100}
            change={changeClearance}
          />
        </div>
        <p>Clearance applies around the area and every exclusion.</p>
      </fieldset>
    </>
  )
}

export function TemplateInspector({ tools }: Props) {
  return (
    <>
      <Calibration tools={tools} />
      <EngravingArea tools={tools} />
      <Exclusions tools={tools} />
    </>
  )
}
