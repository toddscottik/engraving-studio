import { useRef, useState } from 'react'
import { Button, NumberInput, SegmentedControl } from '@mantine/core'
import { Circle, ImagePlus, Pentagon, RectangleHorizontal, ScanLine, X } from 'lucide-react'
import { toPhoto, type Point } from './geometry'
import { exampleSurface, frame, markedSector, reproject, shapePath, type Shape, type Surface } from './surface'
import { initialSector, useEditor } from './store'
import { Field } from './Field'

type Mode = Shape['kind'] | 'Distance' | 'Diameter' | 'Sector'
type Draft = { mode: Mode; points: Point[]; exclude: boolean; edit?: number; replace?: number }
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
  const image = new Image()
  image.src = src
  await image.decode()
  return { src, name: file.name, width: image.naturalWidth, height: image.naturalHeight }
}

export function useTemplateTools(closeDrawer: () => void, showTemplate: () => void) {
  const { design, commit } = useEditor()
  const { surface, sector } = design
  const { boundary, exclusions } = surface
  const view = frame(surface)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [exclude, setExclude] = useState(false)
  const [method, setMethod] = useState<'Distance'|'Diameter'>('Distance')
  const [mm, setMm] = useState<string|number>('')
  const upload = useRef<HTMLInputElement>(null)
  const calibration = draft?.mode === 'Distance' || draft?.mode === 'Diameter'
  const required = draft?.mode === 'Diameter' ? 4 : draft?.mode === 'Polygon' || draft?.mode === 'Sector' ? 3 : 2
  function cancel() { setError(''); setDraft(null) }
  function change(patch: Partial<Surface>) {
    commit({ ...design, surface: { ...surface, ...patch } })
    cancel()
  }
  async function load(file: File) {
    showTemplate()
    try {
      const photo = await loadPhoto(file)
      commit({ layers: [], surface: { ...exampleSurface, photo, boundary: null }, sector: initialSector })
      setExclude(false)
      setMm('')
      cancel()
    } catch { setError('Open a valid PNG, JPEG or WebP photo.') }
  }
  function start(mode: Mode, shape?: Shape, index?: number) {
    setDraft({ mode, points: shape?.points ?? [], exclude: shape ? index !== undefined : exclude, edit: index })
    setError('')
    closeDrawer()
  }
  function pick(p: Point) {
    if (!draft) return
    const { offset, width, height } = view
    if (p.x < offset.x || p.x > offset.x+width || p.y < offset.y || p.y > offset.y+height) {
      setError('Choose a point inside the photo.')
      return
    }
    const points = [...draft.points]
    if (draft.replace !== undefined) points[draft.replace] = p
    else if (points.length < required || draft.mode === 'Polygon') points.push(p)
    else points[points.length-1] = p
    setDraft({ ...draft, points, replace: undefined })
    setError('')
  }
  function finish() {
    if (!draft) return
    const { mode, points, edit } = draft
    try {
      if (mode === 'Distance' || mode === 'Diameter') {
        const pixels = points.map(p => {
          const [x,y] = toPhoto(p,view.calibration)
          return { x,y }
        })
        const next = reproject(surface, { pixels, mm: Number(mm) })
        commit({ ...design, surface: next.surface, layers: design.layers.map(l => ({ ...l, ...next.project(l) })) })
      } else if (mode === 'Sector') {
        const marked = markedSector(points)
        if (!marked) throw Error('Choose a larger outer radius and an arc of at least one degree.')
        commit({ ...design, sector:marked })
      } else {
        const shape = { kind: mode, points }
        const path = shapePath(shape)
        if (Math.abs(path.area) < .001 || path.getIntersections(path).length) throw Error('Draw a closed area without crossing edges.')
        if (draft.exclude) {
          const next = [...exclusions]
          next[edit ?? next.length] = shape
          change({ exclusions: next })
        } else change({ boundary: shape })
      }
      cancel()
    } catch (e) { setError(e instanceof Error ? e.message : 'Check the points.') }
  }
  const count = draft?.points.length ?? 0
  const prompt = draft?.replace !== undefined ? 'Click a new location for point ' + (draft.replace+1)
    : draft?.mode === 'Polygon' ? 'Click each corner, then finish the polygon.'
    : count === required ? 'Click a point to move it, or apply.'
    : draft?.mode === 'Sector' ? ['Click the inner edge.', 'Click the start of the outer arc.', 'Click the end of the arc, clockwise.'][count]
    : draft?.mode === 'Diameter' ? 'Click four points around the same circle.'
    : draft?.mode === 'Distance' ? 'Click both ends of a known distance.'
    : draft?.mode === 'Circle' ? 'Click the center, then the edge.'
    : 'Click two opposite corners.'
  const input = <input hidden ref={upload} type="file" aria-label="Reference photo" accept="image/png,image/jpeg,image/webp"
    onChange={e => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }}/>
  const library = <>
    <h2>Template tools</h2>
    <div className="tools">
      <button disabled={!!draft} onClick={() => upload.current?.click()}><ImagePlus/>Load photo</button>
      {surface.photo && <button disabled={!!draft} onClick={() => {
        commit({ ...design, surface: exampleSurface, sector: initialSector, layers: [] }); cancel()
      }}>Use example</button>}
    </div>
    {!draft && <div className="shape-tools">
      <SegmentedControl fullWidth size="xs" data={['Area','Exclude']} value={exclude ? 'Exclude' : 'Area'}
        onChange={v => setExclude(v === 'Exclude')}/>
      <div className="tools">{tools.map(({mode,icon:Icon}) =>
        <button key={mode} onClick={() => start(mode)}><Icon/>{mode}</button>)}
        {!exclude && <button onClick={() => change({boundary:undefined})}><ScanLine/>Ring sector</button>}
      </div>
    </div>}
    {draft && <div className="draft-controls">
      <p>{prompt} {count} {draft.mode !== 'Polygon' && '/ ' + required}</p>
      <div className="draft-actions">
        <Button size="xs" variant="default" disabled={!count} onClick={() => {
          setDraft({ ...draft, points:draft.points.slice(0,-1), replace:undefined }); setError('')
        }}>Back</Button>
        <Button size="xs" disabled={count < required} onClick={finish}>{calibration ? 'Set scale' : 'Apply'}</Button>
        <button className="cancel-points" aria-label="Cancel points" onClick={cancel}><X/></button>
      </div>
    </div>}
    {error && <p className="warning" role="alert">{error}</p>}
  </>
  const inspector = <>
    <h2>Photo scale</h2>
    <p>{view.scaled ? view.calibration.estimatedMmPerPixel.toPrecision(5) + ' mm/px' : 'Unscaled draft. Set a reference before export.'}</p>
    {surface.reference && <p>{surface.reference.pixels.length === 4 ? 'Circle diameter' : 'Reference distance'} · {surface.reference.mm} mm</p>}
    <SegmentedControl fullWidth size="xs" mt="sm" data={[
      {value:'Distance',label:'Two points'}, {value:'Diameter',label:'Four on circle'},
    ]} disabled={!!draft} value={method} onChange={v => { setMethod(v as typeof method); setMm('') }}/>
    <NumberInput mt="xs" label={method === 'Diameter' ? 'Circle diameter' : 'Known distance'} min={.01}
      suffix=" mm" value={mm} onChange={setMm}/>
    <Button fullWidth mt="sm" variant="default" size="xs" disabled={!!draft || !Number(mm)} onClick={() => start(method)}>Mark reference points</Button>
    <h2>Engraving area</h2>
    {boundary === undefined ? <>
      <div className="fields">
        <Field label="Inner radius" value={sector.inner} min={.1} max={sector.outer-.1} change={inner => commit({ ...design, sector:{...sector,inner} })}/>
        <Field label="Outer radius" value={sector.outer} min={sector.inner+.1} max={10000} change={outer => commit({ ...design, sector:{...sector,outer} })}/>
        <Field label="Rotation" value={sector.angle} min={-180} max={180} suffix="°" change={angle => commit({ ...design, sector:{...sector,angle} })}/>
        <Field label="Sweep" value={sector.sweep} min={1} max={360} suffix="°" change={sweep => commit({ ...design, sector:{...sector,sweep} })}/>
      </div>
      <div className="draft-actions">
        <Button variant="default" size="xs" disabled={!!draft} onClick={() => start('Sector')}>Mark arcs</Button>
        <Button variant="subtle" size="xs" disabled={!!draft} onClick={() => commit({ ...design, sector:initialSector })}>Reset sector</Button>
      </div>
    </> : boundary ? <button className="edit-shape" onClick={() => start(boundary.kind,boundary)}>Edit {boundary.kind.toLowerCase()}</button>
      : <p>Choose an area tool and mark the photo.</p>}
    <h2>Exclusions</h2>
    {!exclusions.length && <p>Use Exclude to mark holes or other protected areas.</p>}
    {exclusions.map((shape,i) => <div key={i} className="cutout">
      <button className="edit-shape" onClick={() => start(shape.kind,shape,i)}>{i+1}. {shape.kind}</button>
      {shape.kind === 'Circle' && <NumberInput size="xs" w={108} aria-label={'Exclusion diameter ' + (i+1)}
        prefix="Ø " suffix=" mm" step={.1} min={.01} max={10000} decimalScale={2}
        value={Number(shapePath(shape).bounds.width.toFixed(2))}
        onChange={value => {
          if (typeof value !== 'number' || value <= 0 || value > 10000) return
          const [center, edge] = shape.points
          const angle = Math.atan2(edge.y-center.y,edge.x-center.x)
          const points = [center, { x:center.x+Math.cos(angle)*value/2, y:center.y+Math.sin(angle)*value/2 }]
          change({ exclusions:exclusions.map((s,j) => i === j ? { ...s, points } : s) })
        }}/>}
      <button aria-label={'Remove exclusion ' + (i+1)} onClick={() => change({exclusions:exclusions.filter((_,j)=>j!==i)})}><X/></button>
    </div>)}
    <div className="clearance"><Field label="Edge clearance" value={surface.clearance} min={0} max={100}
      change={clearance => change({clearance})}/></div>
    <p>Clearance applies around the area and every exclusion.</p>
  </>
  return { draft, pick, cancel, input, library, inspector, open: () => upload.current?.click(),
    replace: (index:number) => draft && setDraft({ ...draft, replace:index }) }
}
