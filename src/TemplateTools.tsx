import { useEffect, useRef, useState } from 'react'
import { Button, Menu, NativeSelect, NumberInput, SegmentedControl } from '@mantine/core'
import { ChevronDown, Circle, ImagePlus, Pentagon, Plus, RectangleHorizontal, X } from 'lucide-react'
import { polar, toPhoto, type Point } from './geometry'
import { areaSize, exampleSurface, frame, reproject, sizedShape, type Shape, type Surface } from './surface'
import example from '../references/chainring/template.json'
import { initialSector, useEditor } from './store'
import { Field } from './Field'
import { photoSize } from './files'

import { moveCorner, updateSize, validShape } from './templateGeometry'
import { useTemplateDrag, withShape, type Draft } from './useTemplateDrag'

type ShapeChange = (next: Shape) => void
type CornerSelection = { index: number; select: (index: number) => void }

function CornerFields({ shape, change, corner }: {
  shape: Shape; change: ShapeChange; corner: CornerSelection
}) {
  const [rejected, setRejected] = useState<Shape | null>(null)
  const point = shape.points[corner.index]
  function edit(axis: keyof Point, value: number) {
    const next = moveCorner(shape,corner.index,{ ...point, [axis]:value })
    if (!validShape(next)) {
      setRejected(shape)
      return
    }
    setRejected(null)
    change(next)
  }
  return <>
    <NativeSelect aria-label="Polygon corner" value={String(corner.index)}
      data={shape.points.map((_,i) => ({ value:String(i), label:'Corner ' + (i+1) + ' of ' + shape.points.length }))}
      onChange={event => corner.select(Number(event.currentTarget.value))}/>
    <div className="fields">
      <Field label="Corner X" value={point.x} commitOnBlur change={x => edit('x',x)}/>
      <Field label="Corner Y" value={point.y} commitOnBlur change={y => edit('y',y)}/>
    </div>
    {rejected === shape && <p role="alert" className="warning">Corner restored. Choose a position where corners stay separate and edges don’t cross.</p>}
  </>
}

function ShapeFields({ shape, change, exclusion = false, corner }: {
  shape: Shape; change: ShapeChange; exclusion?: boolean; corner?: CornerSelection
}) {
  const size = areaSize(shape)
  const field = (label: string, key: keyof typeof size, min?: number) =>
    <Field label={exclusion ? 'Exclusion ' + label[0].toLowerCase() + label.slice(1) : label} min={min} value={size[key]}
      change={n => change(updateSize(shape,{ [key]: n }))}/>
  return <>
    {shape.kind === 'Polygon' ? corner && <CornerFields key={corner.index} shape={shape} change={change} corner={corner}/> :
      shape.kind === 'Circle' ? field('Diameter','width',.01) :
      <div className="fields">{field('Width','width',.01)}{field('Height','height',.01)}</div>}
    <div className="fields">{field('Center X','x')}{field('Center Y','y')}</div>
  </>
}

function RingIcon() {
  return <svg className="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 10a13 13 0 0 1 20 0l-5 5a6.6 6.6 0 0 0-10 0z"/>
    <path d="M12 18v4m-2-2h4"/>
  </svg>
}

const tools = [
  { mode: 'Rectangle', icon: RectangleHorizontal }, { mode: 'Ellipse', icon: Circle },
  { mode: 'Circle', icon: Circle }, { mode: 'Polygon', icon: Pentagon },
] as const

async function loadPhoto(file: File) {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error()
  const src = await new Promise<string>((resolve,reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  return { src, name: file.name, ...await photoSize(src) }
}

export function useTemplateTools(closeDrawer: () => void, showTemplate: () => void) {
  const { design, commit } = useEditor()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [method, setMethod] = useState<'Distance'|'Diameter'>('Distance')
  const [mm, setMm] = useState<string|number>('')
  const [selection, setSelection] = useState({ region:-1, corner:0 })
  function select(region: number, corner?: number) {
    setSelection(previous => ({ region, corner:corner ?? (previous.region === region ? previous.corner : 0) }))
  }
  const upload = useRef<HTMLInputElement>(null)
  const activeRow = useRef<HTMLDivElement>(null)
  const gesture = useTemplateDrag({ design, commit, draft, setDraft, setError, select, finishPoints })
  const { surface,sector } = gesture.preview ?? design
  const { boundary, exclusions } = surface
  const view = frame(surface)
  const calibration = draft?.mode === 'Distance' || draft?.mode === 'Diameter'
  const pointMode = calibration || draft?.mode === 'Polygon'
  const required = draft?.mode === 'Diameter' ? 4 : draft?.mode === 'Polygon' ? 3 : 2
  const active = selection.region < exclusions.length ? selection.region : -1
  const selectedShape = active < 0 ? boundary : exclusions[active]
  const corner = selectedShape?.kind === 'Polygon' ? {
    index: Math.min(selection.corner,selectedShape.points.length-1),
    select: (index: number) => select(active,index),
  } : undefined
  useEffect(() => {
    if (active >= 0) activeRow.current?.scrollIntoView({ block:'nearest' })
  },[active])
  function cancel() { gesture.reset(); setError(''); setDraft(null) }
  function resetForSurface(next: Surface) {
    cancel()
    setSelection({ region:-1, corner:0 })
    setMethod(next.reference?.pixels.length === 4 ? 'Diameter' : 'Distance')
    setMm(next.reference?.mm ?? '')
  }
  function change(patch: Partial<Surface>) {
    commit({ ...design, surface: { ...surface, ...patch } })
    cancel()
  }
  async function load(file: File) {
    showTemplate()
    try {
      const photo = await loadPhoto(file)
      const next = { ...exampleSurface, photo, boundary: null }
      commit({ layers: [], surface: next, sector: initialSector })
      resetForSurface(next)
    } catch { setError('Open a valid PNG, JPEG or WebP photo.') }
  }
  function start(mode: Draft['mode'], exclusion?: number) {
    setDraft({ mode, points:[], exclusion })
    setError('')
    closeDrawer()
  }
  const drawingPolygon = draft?.mode === 'Polygon' && draft.exclusion === undefined
  const selectedKind = drawingPolygon ? 'Polygon' : boundary === undefined ? 'Ring sector' : boundary?.kind
  const size = boundary && areaSize(boundary)
  function selectShape(kind: Shape['kind'] | 'Ring sector') {
    select(-1)
    if (kind === selectedKind) return
    if (kind === 'Ring sector') return change({ boundary: undefined })
    if (kind === 'Polygon') return start('Polygon')
    const center = boundary === undefined ? polar((sector.inner + sector.outer)/2,sector.angle) :
      { x:view.offset.x + view.width/2, y:view.offset.y + view.height/2 }
    const width = size?.width ?? Math.min(view.width*.5,75)
    const height = size?.height ?? Math.min(view.height*.3,20)
    const bounds = { x:size?.x ?? center.x, y:size?.y ?? center.y, width, height }
    if (kind === 'Circle') bounds.width = Math.min(width,height)
    change({ boundary:sizedShape(kind,bounds) })
  }
  function centerOnReference(shape: Shape, index: number, points: Point[]) {
    const box = areaSize(shape)
    const distance = (p: Point) => Math.hypot(box.x-p.x,box.y-p.y)
    const nearest = points.reduce((a,b) => distance(a) <= distance(b) ? a : b)
    commit(withShape(design,index,updateSize(shape,nearest)))
  }
  function finishPoints(current: Draft) {
    const { mode, points, exclusion } = current
    try {
      if (mode === 'Distance' || mode === 'Diameter') {
        const pixels = points.map(p => {
          const [x,y] = toPhoto(p,view.calibration)
          return { x,y }
        })
        const next = reproject(surface, { pixels, mm: Number(mm) })
        commit({ ...design, surface: next.surface, layers: design.layers.map(l => ({ ...l, ...next.project(l) })) })
      } else if (mode === 'Polygon') {
        const shape = { kind:mode, points }
        if (!validShape(shape)) throw Error('Draw a polygon without crossing edges.')
        commit(withShape(design,exclusion ?? -1,shape))
        select(exclusion ?? -1,0)
      }
      cancel()
    } catch (e) { setError(e instanceof Error ? e.message : 'Check the points.') }
  }
  const count = draft?.points.length ?? 0
  const prompt = draft?.mode === 'Polygon' ? 'Click to add corners. Double-click the last corner or click the first to finish.'
    : calibration && count === required ? 'Drag the points to adjust, then set the scale.'
    : draft?.mode === 'Sector' ? 'Drag clockwise from the inner edge to the outer edge.'
    : draft?.mode === 'Diameter' ? 'Click four points around the same circle.'
    : draft?.mode === 'Distance' ? 'Drag between the ends of the known distance.'
    : draft?.mode === 'Circle' ? 'Drag from the center to the edge.'
    : 'Drag from one corner to the opposite corner.'
  const input = <input hidden ref={upload} type="file" aria-label="Reference photo" accept="image/png,image/jpeg,image/webp"
    onChange={e => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }}/>
  const library = <>
    <h2>Template tools</h2>
    <div className="tools">
      <button disabled={!!draft} onClick={() => upload.current?.click()}><ImagePlus/>Load photo</button>
      {surface.photo && <button disabled={!!draft} onClick={() => {
        commit({ ...design, surface: exampleSurface, sector: initialSector, layers: [] })
        resetForSurface(exampleSurface)
      }}>Use example</button>}
    </div>
    {!draft && <div className="template-summary">
      <h2>Reference photo</h2>
      <p>{surface.photo?.name ?? 'Aero chainring'}</p>
      <p>{surface.photo?.width ?? example.imageSizePx[0]} × {surface.photo?.height ?? example.imageSizePx[1]} px</p>
      <p>{boundary === undefined ? 'Drag the band to rotate it. Drag the handles to change its radii or sweep.'
        : boundary && boundary.kind !== 'Polygon' ? 'Drag on empty space to redraw. Drag a shape to move it or a handle to resize it.'
        : 'Choose a shape in the inspector. Drag a shape to move it or a vertex to adjust its outline.'}</p>
    </div>}
    {draft && <div className="draft-controls">
      <h2>{calibration ? 'Photo calibration' : draft.exclusion !== undefined ? 'Mark exclusion' : 'Draw ' + (draft.mode === 'Sector' ? 'ring sector' : draft.mode.toLowerCase())}</h2>
      <p>{prompt} {pointMode && (calibration ? count + ' / ' + required : count + ' corners')}</p>
      <div className="draft-actions">
        {pointMode && <><Button size="xs" variant="default" disabled={!count} onClick={() => {
          setDraft({ ...draft, points:draft.points.slice(0,-1) }); setError('')
        }}>Back</Button>
        <Button size="xs" disabled={count < required} onClick={() => finishPoints(draft)}>{calibration ? 'Set scale' : 'Apply'}</Button></>}
        <Button size="xs" variant="subtle" color="gray" onClick={cancel}>Cancel</Button>
      </div>
    </div>}
    {error && <p className="warning" role="alert">{error}</p>}
  </>
  const inspector = <>
    <details key={String(view.scaled)} className="calibration" open={!view.scaled}>
    <summary><h2>Photo calibration</h2><ChevronDown/></summary>
    <p>{view.scaled ? 'Mark new points to update the scale.' : 'Unscaled draft. Set a reference before export.'}</p>
    {surface.reference && <p>{surface.reference.pixels.length === 4 ? 'Circle diameter' : 'Reference distance'} · {surface.reference.mm} mm</p>}
    <SegmentedControl fullWidth size="xs" mt="sm" data={[
      {value:'Distance',label:'Two points'}, {value:'Diameter',label:'Four on circle'},
    ]} disabled={!!draft} value={method} onChange={v => { setMethod(v as typeof method); setMm('') }}/>
    <NumberInput mt="xs" label={method === 'Diameter' ? 'Circle diameter' : 'Known distance'} min={.01}
      suffix=" mm" value={mm} onChange={setMm}/>
    <Button fullWidth mt="sm" variant="default" size="xs" disabled={!!draft || !Number(mm)} onClick={() => start(method)}>Mark reference points</Button>
    </details>
    {view.scaled && <p>{view.calibration.estimatedMmPerPixel.toPrecision(5)} mm/px</p>}
    <h2>Engraving area</h2>
    <div className="area-shapes" role="group" aria-label="Area shape">
      {[...tools, {mode:'Ring sector' as const,icon:RingIcon}].map(({mode,icon:Icon}) =>
        <button key={mode} disabled={!!draft} aria-pressed={selectedKind === mode}
          onClick={() => selectShape(mode)}>
          <Icon/>{mode}
        </button>)}
    </div>
    <fieldset className="shape-fields" disabled={!!draft}>
    {drawingPolygon ? <p>Double-click to finish or choose Apply.</p> : boundary === undefined ? <>
      <div className="fields">
        <Field label="Inner radius" value={sector.inner} min={.1} max={sector.outer-.1} change={inner => commit({ ...design, sector:{...sector,inner} })}/>
        <Field label="Outer radius" value={sector.outer} min={sector.inner+.1} max={10000} change={outer => commit({ ...design, sector:{...sector,outer} })}/>
        <Field label="Rotation" value={sector.angle} min={-180} max={180} suffix="°" change={angle => commit({ ...design, sector:{...sector,angle} })}/>
        <Field label="Sweep" value={sector.sweep} min={1} max={360} suffix="°" change={sweep => commit({ ...design, sector:{...sector,sweep} })}/>
      </div>
      <div className="draft-actions">
        <Button variant="default" size="xs" disabled={!!draft} onClick={() => start('Sector')}>Draw ring sector</Button>
        <Button variant="subtle" size="xs" disabled={!!draft} onClick={() => commit({ ...design, sector:initialSector })}>Reset sector</Button>
      </div>
    </> : boundary && size ? <>
      <ShapeFields shape={boundary} corner={active < 0 ? corner : undefined} change={next => change({boundary:next})}/>
      <div className="draft-actions">
        <Button size="xs" variant="default" onClick={() => start(boundary.kind)}>Draw {boundary.kind.toLowerCase()}</Button>
        {active >= 0 && <Button size="xs" variant="subtle" onClick={() => select(-1)}>Select area</Button>}
      </div>
    </> : <p>Choose the shape of the engraving area.</p>}
    </fieldset>
    <h2>Exclusions and clearance</h2>
    <Menu position="bottom-start" width="target" shadow="sm">
      <Menu.Target><Button fullWidth size="xs" variant="default" disabled={!!draft} leftSection={<Plus/>}>Add exclusion</Button></Menu.Target>
      <Menu.Dropdown>{tools.map(({mode, icon:Icon}) =>
        <Menu.Item key={mode} leftSection={<Icon/>} onClick={() => start(mode,exclusions.length)}>{mode}</Menu.Item>)}</Menu.Dropdown>
    </Menu>
    <fieldset className="shape-fields" disabled={!!draft}>
    {exclusions.map((shape,i) => <div key={i} ref={i === active ? activeRow : null} className="exclusion" data-selected={active === i}>
      <div className="cutout">
        <button className="edit-shape" aria-expanded={active === i} onClick={() => select(active === i ? -1 : i)}>
          <ChevronDown/>{i+1}. {shape.kind}
        </button>
        <button aria-label={'Remove exclusion ' + (i+1)} onClick={() => {
          select(-1)
          change({exclusions:exclusions.filter((_,j)=>j!==i)})
        }}><X/></button>
      </div>
      {active === i && <>
        <ShapeFields shape={shape} exclusion corner={corner} change={next => commit(withShape(design,i,next))}/>
        {view.points.length > 0 && <Button size="xs" variant="subtle" fullWidth
          onClick={() => centerOnReference(shape,i,view.points)}>Center on nearest reference</Button>}
      </>}
    </div>)}
    <div className="clearance"><Field label="Edge clearance" value={surface.clearance} min={0} max={100}
      change={clearance => change({clearance})}/></div>
    <p>Clearance applies around the area and every exclusion.</p>
    </fieldset>
  </>
  return { draft, cancel, resetForSurface, input, library, inspector, open: () => upload.current?.click(),
    finishPolygon: () => {
      if (draft?.mode === 'Polygon' && draft.points.length >= 3) finishPoints(draft)
    },
    gesture, active, corner, sector, surface }
}
