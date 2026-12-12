import { useMemo, useRef, useState } from 'react'
import { Button, Checkbox, ColorInput, Drawer, Menu, NumberInput, SegmentedControl } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { AlertCircle, CheckCircle2, ChevronDown, Download, Eye, FolderOpen, ImagePlus, PanelRight, Pencil, Redo2, Save, Signature as Sign, Type, X, Undo2, Upload } from 'lucide-react'
import template from '../references/chainring/template.json'
import { Canvas } from './Canvas'
import { Signature, centered, usePen } from './ink'
import { artworkSvg, download, openProject, readArtwork, saveProject } from './files'
import { FontPicker, useFontLibrary } from './FontPicker'
import { measure, polar, sectorPath } from './geometry'
import type { Fonts, Layer, Transform } from './geometry'
import { colors, initialSector, useEditor } from './store'

type FieldProps = { label: string; value: number; change: (n: number) => void; min?: number; max?: number; suffix?: string }

function Field({ label, value, change, min = -150, max = 150, suffix = ' mm' }: FieldProps) {
  const [draft, setDraft] = useState<number | string | null>(null)
  function apply(n: number | string | null) {
    if (typeof n === 'number' && n !== value) change(Math.min(max, Math.max(min, n)))
    setDraft(null)
  }
  return <NumberInput label={label} size="sm" min={min} max={max} suffix={suffix}
    step={suffix === '°' ? 1 : .1} decimalScale={2} value={draft ?? +value.toFixed(2)}
    onChange={v => { setDraft(v); if (typeof v === 'number' && v >= min && v <= max) change(v) }}
    onBlur={() => apply(draft)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}/>
}

const title = (layer: Layer) => layer.type === 'text' ? layer.text || 'Empty caption' : layer.name
const toolIcons = { text: Type, drawing: Pencil, svg: ImagePlus }

export function App({ fonts }: { fonts: Fonts }) {
  const { design, selected, select, commit, undo, redo, past, future } = useEditor()
  const { layers, sector } = design
  const [transform, setTransform] = useState<Transform | null>(null)
  const [templateMode, setTemplateMode] = useState(false)
  const [guides, setGuides] = useState(true)
  const [preview, setPreview] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [pad, setPad] = useState(false)
  const [strokeWidth, setStrokeWidth] = useState(.9)
  const [message, setMessage] = useState('')
  const [drawer, setDrawer] = useState(false)
  const narrow = useMediaQuery('(max-width: 900px)')
  const upload = useRef<HTMLInputElement>(null)
  const project = useRef<HTMLInputElement>(null)
  const pen = usePen()
  const library = useFontLibrary()
  const area = useMemo(() => sectorPath(sector), [sector])
  const placed = useMemo(() => layers.map(layer => measure(layer, area, fonts)), [layers, area, fonts])
  const measured = transform ? placed.map(m => m.layer.id === selected
    ? measure({ ...m.layer, ...transform }, area, fonts) : m) : placed
  const active = measured.find(m => m.layer.id === selected)
  const item = active?.layer
  const invalid = measured.find(m => !m.valid)
  const allowed = !!layers.length && !invalid && !drawing && !templateMode && !transform
  function patch(changes: Partial<Layer>) {
    const next = layers.map(layer => layer.id === selected ? { ...layer, ...changes } as Layer : layer)
    commit({ ...design, layers: next })
  }
  function changeSector(changes: Partial<typeof sector>) {
    commit({ ...design, sector: { ...sector, ...changes } })
  }
  function add(layer: Layer) {
    const current = useEditor.getState().design
    commit({ ...current, layers: [...current.layers, layer] }, layer.id)
    setPreview(false)
    setMessage('')
  }
  function placement() {
    return { ...polar((sector.inner + sector.outer) / 2, sector.angle),
      id: crypto.randomUUID(), rotation: 0, color: colors[0] }
  }
  function addText() {
    add({ ...placement(), type: 'text', text: 'Your caption', size: 8, font: 'Inter', spacing: 0, curved: false, direction: 'up',
      radius: template.initialTextBaselineRadiusMm })
    if (narrow) setDrawer(true)
  }
  function finishDrawing() {
    if (pen.lines.length) add({ ...placement(), ...centered(pen.lines), type: 'drawing',
      pen: strokeWidth, scale: 1, name: 'Freehand drawing' })
    pen.clear()
    setDrawing(false)
  }
  async function loadFile(file: File, kind: 'svg' | 'project') {
    try {
      const text = await file.text()
      if (kind === 'project') {
        const next = openProject(text)
        const nextArea = sectorPath(next.sector)
        next.layers.forEach(layer => measure(layer, nextArea, fonts))
        commit(next, next.layers.at(-1)?.id)
        setTemplateMode(false)
        setPreview(false)
        setMessage('')
      } else {
        const graphic = { ...placement(), type: 'svg' as const, name: file.name, paths: readArtwork(text), scale: 1 }
        measure(graphic, area, fonts)
        add(graphic)
      }
    } catch {
      setMessage(kind === 'svg' ? 'Use an SVG with filled paths. Outline strokes and flatten transforms first.' :
        'Choose an Engraving Studio chainring project saved by this version.')
    }
  }
  const actionList = [
    { icon: Type, label: 'Add text', action: addText },
    { icon: Pencil, label: 'Draw on item', action: () => { setDrawing(true); setPreview(false) } },
    { icon: Sign, label: 'Signature pad', action: () => setPad(true) },
    { icon: Upload, label: 'Upload SVG', action: () => upload.current?.click() },
  ]
  const inspector = <>
    <SegmentedControl fullWidth data={['Artwork','Template']} value={templateMode ? 'Template' : 'Artwork'}
      disabled={drawing} onChange={tab => { setTemplateMode(tab === 'Template'); setPreview(false) }}/>
    {templateMode ? <>
      <h2>Engraving area</h2>
      <p>Set the band’s inner and outer edges, then choose its position and how far it wraps around the center.</p>
      <div className="fields">
        <Field label="Inner radius" value={sector.inner} min={1} max={sector.outer - .1} change={inner => changeSector({inner})}/>
        <Field label="Outer radius" value={sector.outer} min={sector.inner + .1} max={116} change={outer => changeSector({outer})}/>
        <Field label="Rotation" value={sector.angle} min={-180} max={180} suffix="°" change={angle => changeSector({angle})}/>
        <Field label="Sweep" value={sector.sweep} min={1} max={360} suffix="°" change={sweep => changeSector({sweep})}/>
      </div>
      <Button variant="default" size="xs" onClick={() => changeSector(initialSector)}>Reset sector</Button>
      <h2>Photo calibration</h2>
      <dl><dt>Image scale</dt><dd>{calibration.estimatedMmPerPixel} mm/px</dd></dl>
      <p>Reference points set the center and scale. Check the fit against the actual item.</p>
    </> : drawing ? <>
      <h2>Freehand drawing</h2>
      <Field label="Stroke width" value={strokeWidth} min={.1} max={8} change={setStrokeWidth}/>
      <p>Draw directly on the item. Finish to group your strokes as one layer.</p>
    </> : item ? <div key={item.id}>
      {item.type === 'text' ? <>
        <FontPicker layer={item} library={library} patch={patch}/>
        <div className="fields">
          <Field label="Text size" min={1} max={60} value={item.size} change={size => patch({size})}/>
          <Field label="Letter spacing" min={-5} max={30} value={item.spacing} change={spacing => patch({spacing})}/>
        </div>
      </> : <>
        <h2 className="asset-title">{item.name}</h2>
        <div className="fields">
          <Field label="Scale" min={1} max={10000} suffix="%" value={item.scale * 100} change={scale => patch({scale:scale/100})}/>
          {item.type === 'drawing' && <Field label="Stroke width" min={.1*item.scale} max={8*item.scale}
            value={item.pen * item.scale} change={width => patch({ pen: Math.min(8, Math.max(.1, width / item.scale)) })}/>}
        </div>
      </>}
      <div className="color-row">
        <ColorInput label="Color" format="hex" value={item.color} swatches={colors} swatchesPerRow={6}
          onChange={color => { if (/^#[0-9a-f]{6}$/i.test(color)) patch({color}) }}/>
        <div className="swatches">{colors.map(color => <button key={color} aria-label={'Set color '+color}
          aria-pressed={item.color.toUpperCase() === color} style={{backgroundColor:color}} onClick={() => patch({color})}/>)}</div>
      </div>
      {item.type === 'text' && <>
        <h2>Text path</h2>
        <SegmentedControl fullWidth size="xs" value={item.curved ? item.direction : 'straight'}
          data={[{value:'straight',label:'Straight'}, {value:'up',label:'Arch up'}, {value:'down',label:'Arch down'}]}
          onChange={value => patch({ curved:value !== 'straight', direction:value === 'down' ? 'down' : 'up' })}/>
        {item.curved ? <div className="fields radius">
          <Field label="Curve radius" min={5} max={1000} value={item.radius} change={radius => patch({radius})}/>
          <p>A smaller radius makes a tighter curve.</p>
        </div> : <p className="curve-help">Drag the line under the text to bend it.</p>}
      </>}
      <h2>Placement</h2>
      <div className="fields">
        <Field label="X position" value={item.x} change={x => patch({x})}/>
        <Field label="Y position" value={item.y} change={y => patch({y})}/>
      </div>
      <Field label="Rotation" suffix="°" min={-360} max={360} value={item.rotation} change={rotation => patch({rotation})}/>
    </div> : <p>Add text, draw on the face, or upload an SVG to begin.</p>}
  </>
  const fitStatus = !templateMode && !drawing && item && (
    <div className={invalid ? 'status warning' : 'status'} role="status">
      {invalid ? <AlertCircle/> : <CheckCircle2/>}
      {invalid ? invalid.error || (invalid.layer.id === selected ? 'Crosses the engraving boundary' : title(invalid.layer)+' crosses the boundary') : 'Inside engraving area'}
    </div>
  )
  return <>
    <header>
      <div className="brand">
        <svg viewBox="0 0 36 36" width="34" height="34" aria-label="Laser engraving" role="img">
          <path fill="#192d3e" d="M10 2h16v6H10zm1 8h14l-4 7h-6zM2 28h13l3 3 3-3h13v5H2z"/>
          <path fill="none" stroke="#1479c7" strokeWidth="2.1" strokeLinecap="round" d="M18 18v9m-4-3-3-3m11 3 3-3"/>
        </svg>Engraving Studio
      </div>
      <div className="history">
        <button aria-label="Undo" disabled={!past.length || drawing} onClick={undo}><Undo2/></button>
        <button aria-label="Redo" disabled={!future.length || drawing} onClick={redo}><Redo2/></button>
      </div>
      <div className="project-actions">
        <Menu shadow="md" position="bottom-end">
          <Menu.Target><Button variant="default" size="sm" disabled={drawing} rightSection={<ChevronDown/>}>Project</Button></Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<FolderOpen/>} onClick={() => project.current?.click()}>Open project</Menu.Item>
            <Menu.Item leftSection={<Save/>} onClick={() => saveProject(design)}>Save project</Menu.Item>
          </Menu.Dropdown>
        </Menu>
        <Button size="sm" variant="default" disabled={drawing || templateMode || (!layers.length && !preview)} leftSection={<Eye/>}
          onClick={() => setPreview(!preview)}>{preview ? 'Exit preview' : 'Preview'}</Button>
        <Button size="sm" color="dark" disabled={!allowed} leftSection={<Download/>}
          onClick={() => download('chainring.svg','image/svg+xml',artworkSvg(measured))}>Export SVG</Button>
      </div>
    </header>
    <input hidden ref={project} type="file" accept=".json" aria-label="Project file" onChange={e => {
      const file = e.target.files?.[0]; if (file) void loadFile(file, 'project'); e.target.value=''
    }}/>
    <input hidden ref={upload} type="file" accept=".svg" aria-label="SVG artwork" onChange={e => {
      const file = e.target.files?.[0]; if (file) void loadFile(file,'svg'); e.target.value=''
    }}/>
    {message && <div className="notice" role="alert">{message}<Button variant="subtle" color="dark" onClick={() => setMessage('')}>Dismiss</Button></div>}
    <main>
      <aside className="library">
        {templateMode ? <><h2>Template setup</h2><p>Define where artwork can be placed. Switch back to Artwork to see your design.</p></> :
          drawing ? <div className="tools">
            <button disabled={!pen.lines.length} onClick={pen.undo}><Undo2/>Undo stroke</button>
            <Button onClick={finishDrawing}>{pen.lines.length ? 'Done drawing' : 'Exit drawing'}</Button>
          </div> : <>
          <h2>Artwork tools</h2>
          <div className="tools">{actionList.map(({ icon: Icon, label, action }) =>
            <button key={label} onClick={action}><Icon/>{label}</button>)}</div>
          <div className="layer-heading"><h2>Layers</h2><span>{layers.length}</span></div>
          <div className="layers">{[...measured].reverse().map(({ layer, valid }) => {
            const Icon = layer.type === 'drawing' && layer.name === 'Signature' ? Sign : toolIcons[layer.type]
            return <div className="layer" key={layer.id}>
              <button aria-pressed={layer.id === selected} onClick={() => {select(layer.id); setPreview(false)}}>
              <Icon/><span>{title(layer)}</span>{!valid && <AlertCircle className="warning"/>}</button>
              <button className="remove" aria-label={'Remove ' + title(layer)} title="Remove layer"
                onClick={() => commit({ ...design, layers: layers.filter(l => l.id !== layer.id) })}><X/></button>
            </div>
          })}</div>
        </>}
      </aside>
      <div className="workspace">
        <div className="topline"><div><h1>Aero chainring</h1><p>PASS QUEST · 56T · Front face</p></div>
          {narrow && <Button variant="default" size="xs" leftSection={<PanelRight/>} onClick={() => setDrawer(true)}>Inspector</Button>}
        </div>
        <Canvas {...{ measured, selected, templateMode, preview, drawing, guides, pen, strokeWidth, select }}
          area={area.pathData} onTransform={(p, done) => {
            if (done && p) patch(p)
            setTransform(done ? null : p)
          }}/>
        <footer>{preview ? 'Satin metal simulation' : templateMode ? 'Reference points and center' : drawing ? 'Drawing on the item' :
          <><Checkbox size="xs" label="Area guides" checked={guides} onChange={e => setGuides(e.currentTarget.checked)}/>
          {guides && <span className="violation">Outside area</span>}</>}
          <span className="units">Units · mm</span></footer>
      </div>
      {narrow ? <Drawer opened={drawer} onClose={() => setDrawer(false)} position="right" size="min(340px, 92vw)" title="Inspector">
        <div className="inspector">{inspector}{fitStatus}</div></Drawer> :
        <aside className="inspector">
          <div className="properties">{inspector}</div>
          {fitStatus}
        </aside>}
    </main>
    {pad && <Signature close={() => setPad(false)} place={(lines, width) => {
      add({ ...placement(), type: 'drawing', lines: centered(lines).lines, scale: 1, pen: width, name: 'Signature' })
      setPad(false)
    }}/>}
  </>
}

const { calibration } = template
