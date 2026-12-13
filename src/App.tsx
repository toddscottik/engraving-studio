import { useMemo, useRef, useState } from 'react'
import { Button, Checkbox, ColorInput, Drawer, Menu, SegmentedControl, Tooltip } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { AlertCircle, CheckCircle2, ChevronDown, Download, Eye, FolderOpen, ImagePlus, PanelRight, Pencil, Redo2, Save, Signature as Sign, Type, X, Undo2, Upload } from 'lucide-react'
import template from '../references/chainring/template.json'
import { Canvas } from './Canvas'
import { GuideSettings } from './Guides'
import type { Guide } from './alignment'
import { Signature, centered, usePen } from './ink'
import { artworkSvg, download, ProjectError, readProjectFile, readArtwork, saveProject } from './files'
import { ArtworkImportError } from './svg'
import { FontPicker, useFontLibrary } from './FontPicker'
import { measure, polar } from './geometry'
import type { Fonts, Layer, Measured, Transform } from './geometry'
import { outputLayout } from './output'
import { colors, useEditor } from './store'

import { Field } from './Field'
import { engravingArea, frame, type Surface } from './surface'
import { useTemplateTools } from './TemplateTools'
import { checkField, type MarkingField } from './machine'
import { MachineSettings, MachineStatus } from './MachineField'

const title = (layer: Layer) => layer.type === 'text' ? layer.text || 'Empty caption' : layer.name
const toolIcons = { text: Type, drawing: Pencil, svg: ImagePlus }

function ExportButtons({ measured, surface, blocked, notify, perLayer }: {
  measured: Measured[]; surface: Surface; blocked: string; notify: (message: string) => void; perLayer: boolean
}) {
  const [printing, setPrinting] = useState(false)
  const layout = outputLayout(measured, surface)
  const reason = blocked || layout.reason
  async function printSheet() {
    setPrinting(true)
    notify('')
    try {
      const { placementPdf } = await import('./placement')
      const pdf = await placementPdf(measured,surface)
      download('placement.pdf','application/pdf',new Uint8Array(pdf))
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create the placement sheet.')
    } finally {
      setPrinting(false)
    }
  }
  const mm = (value: number) => Number(value.toFixed(3))
  const details = 'reason' in layout ? null : <div className="export-details">
    <dl>
      <dt>Artwork</dt><dd>{mm(layout.bounds.width)} × {mm(layout.bounds.height)} mm</dd>
      <dt>Center offset</dt><dd>X {mm(layout.bounds.center.x)}, Y {mm(layout.bounds.center.y)} mm</dd>
      <dt>Page</dt><dd>{mm(layout.width)} × {mm(layout.height)} mm</dd>
    </dl>
    {perLayer ? 'Full layout. Download one SVG per setup in the marking field settings.' : 'Check size and position after import.'}
  </div>
  return <>
    <Tooltip label={reason || 'Print the placement sheet at 100% and check the scale bar.'}
      position="bottom-end" multiline maw={260} openDelay={250} events={{ hover:true, focus:true, touch:false }}>
      <span className="export-action pdf-action" tabIndex={reason ? 0 : undefined}>
        <Button size="sm" variant="default" disabled={!!reason} loading={printing} onClick={printSheet}
          aria-label="Placement PDF"><span className="pdf-label">Placement&nbsp;</span>PDF</Button>
      </span>
    </Tooltip>
    <Tooltip label={reason || details} position="bottom-end" offset={8} openDelay={250}
      multiline maw={310} events={{ hover:true, focus:true, touch:false }}>
      <span className="export-action" tabIndex={reason ? 0 : undefined}>
        <Button size="sm" color="dark" disabled={!!reason} leftSection={<Download/>}
          onClick={() => download(surface.photo ? 'artwork.svg' : 'chainring.svg','image/svg+xml',artworkSvg(measured,surface))}>
          Export SVG
        </Button>
      </span>
    </Tooltip>
  </>
}

export function App({ fonts }: { fonts: Fonts }) {
  const { design, selected, select, commit, undo, redo, past, future } = useEditor()
  const { layers, sector, surface } = design
  const view = frame(surface)
  const ready = view.scaled && surface.boundary !== null
  const [transform, setTransform] = useState<Transform | null>(null)
  const [templateMode, setTemplateMode] = useState(false)
  const [guides, setGuides] = useState(true)
  const [alignment,setAlignment] = useState({ rulers:true,visible:true,snap:true })
  const lines = design.guides ?? []
  function changeGuides(next:Guide[]) {
    if (next.length > lines.length) setAlignment({...alignment,visible:true})
    commit({...design,guides:next})
  }
  const [preview, setPreview] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [fieldOpen, setEditingField] = useState(false)
  const editingField = fieldOpen && view.scaled && !templateMode
  const [fieldPreview, setFieldPreview] = useState<MarkingField>()
  const [pad, setPad] = useState(false)
  const [strokeWidth, setStrokeWidth] = useState(.9)
  const [message, setMessage] = useState('')
  const [drawer, setDrawer] = useState(false)
  const narrow = useMediaQuery('(max-width: 900px)')
  const upload = useRef<HTMLInputElement>(null)
  const project = useRef<HTMLInputElement>(null)
  const [projectSession, setProjectSession] = useState(0)
  const pen = usePen()
  const library = useFontLibrary()
  const tools = useTemplateTools(() => setDrawer(false), () => { setTemplateMode(true); setPreview(false); setEditingField(false) })
  const area = useMemo(() => engravingArea(tools.surface,tools.sector), [tools.surface,tools.sector])
  const placed = useMemo(() => templateMode ? [] : layers.map(layer => measure(layer, area, fonts)), [layers, area, fonts,templateMode])
  const measured = transform ? placed.map(m => m.layer.id === selected
    ? measure({ ...m.layer, ...transform }, area, fonts) : m) : placed
  const active = measured.find(m => m.layer.id === selected)
  const item = active?.layer
  const sizeBeforeRotation = active?.localBounds
  const invalid = measured.find(m => !m.valid)
  const field = fieldPreview ?? design.markingField
  const machine = useMemo(() => checkField(field,measured,view.scaled),[field,measured,view.scaled])
  function changeField(markingField?: MarkingField) {
    commit({ ...design, markingField })
    if (!markingField) setEditingField(false)
  }
  function toggleField() {
    setEditingField(!editingField)
    setPreview(false)
    setGuides(true)
    if (editingField && narrow) setDrawer(false)
  }
  const exportBlocked = templateMode ? 'Switch to Artwork to export.' : drawing ? 'Finish drawing to export.'
    : transform ? 'Finish the current edit to export.' : area.isEmpty() ? 'No usable engraving area remains.' : ''
  function patch(changes: Partial<Layer>) {
    const next = layers.map(layer => layer.id === selected ? { ...layer, ...changes } as Layer : layer)
    commit({ ...design, layers: next })
  }
  function removeLayer(id:string) {
    let { markingField } = design
    if (markingField?.groups) {
      const groups = markingField.groups.map(ids => ids.filter(value => value !== id)).filter(ids => ids.length)
      markingField = { ...markingField,groups:groups.length ? groups : undefined }
    }
    commit({ ...design,markingField,layers:layers.filter(l => l.id !== id) })
  }
  function add(layer: Layer) {
    const current = useEditor.getState().design
    commit({ ...current, layers: [...current.layers, layer] }, layer.id)
    setPreview(false)
    setEditingField(false)
    setMessage('')
  }
  function placement() {
    return { ...(surface.boundary === undefined ? polar((sector.inner + sector.outer) / 2, sector.angle)
      : { x: area.bounds.center.x, y: area.bounds.center.y }),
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
  function save() {
    try {
      saveProject(design)
      setMessage('')
    } catch (error) {
      setMessage(error instanceof ProjectError ? error.message : 'Could not save this project. Your changes are still in the editor.')
    }
  }
  async function loadFile(file: File, kind: 'svg' | 'project') {
    try {
      const text = await file.text()
      if (kind === 'project') {
        const next = await readProjectFile(text)
        const nextArea = engravingArea(next.surface,next.sector)
        const checked = next.layers.map(layer => measure(layer, nextArea, fonts))
        const issue = checked.find(m => !m.valid)
        tools.resetForSurface(next.surface)
        commit(next, issue?.layer.id ?? next.layers.at(-1)?.id)
        setProjectSession(n => n + 1)
        setTransform(null)
        setEditingField(false)
        setFieldPreview(undefined)
        setTemplateMode(!next.layers.length)
        setPreview(false)
        setMessage('')
      } else {
        const graphic = { ...placement(), type: 'svg' as const, name: file.name, paths: readArtwork(text), sourceSvg: text, scale: 1 }
        measure(graphic, area, fonts)
        add(graphic)
      }
    } catch (error) {
      setMessage(error instanceof ArtworkImportError || error instanceof ProjectError ? error.message :
        kind === 'svg' ? 'Could not read the SVG geometry. Check the paths and try again.' :
        'Could not open this project. Choose a valid .engraving.json file.')
    }
  }
  const actionList = [
    { icon: Type, label: 'Add text', action: addText },
    { icon: Pencil, label: 'Draw on item', action: () => { setDrawing(true); setPreview(false); setEditingField(false) } },
    { icon: Sign, label: 'Signature pad', action: () => setPad(true) },
    { icon: Upload, label: 'Upload SVG', action: () => upload.current?.click() },
  ]
  const inspector = <>
    <SegmentedControl fullWidth data={['Artwork','Template']} value={templateMode ? 'Template' : 'Artwork'}
      disabled={drawing} onChange={tab => { tools.cancel(); setTemplateMode(tab === 'Template'); setPreview(false); setEditingField(false) }}/>
    {templateMode ? tools.inspector : editingField ?
      <MachineSettings field={field} result={machine} change={changeField} {...{measured,selected,select,surface}}/> : drawing ? <>
      <h2>Freehand drawing</h2>
      <Field label="Stroke width" value={strokeWidth} min={.1} max={8} change={setStrokeWidth}/>
      <p>Draw directly on the item. Finish to group your strokes as one layer.</p>
    </> : item ? <div key={projectSession + ':' + item.id}>
      {item.type === 'text' ? <>
        <FontPicker layer={item} library={library} patch={patch}/>
        <div className="fields">
          <Field label="Text size" min={1} max={60} value={item.size} change={size => patch({size})}/>
          <Field label="Letter spacing" min={-5} max={30} value={item.spacing} change={spacing => patch({spacing})}/>
        </div>
      </> : <>
        <h2 className="asset-title">{item.name}</h2>
        <div className="fields">
          {sizeBeforeRotation && (['width','height'] as const).map(axis => {
            const size = sizeBeforeRotation[axis] / item.scale
            return size > 0 && <Field key={axis} label={axis === 'width' ? 'Width' : 'Height'} commitOnBlur
              min={size * .01} max={size * 100} value={size * item.scale}
              change={value => patch({scale: Math.min(100, value / size)})}/>
          })}
          <Field label="Scale" min={1} max={10000} suffix="%" value={item.scale * 100} change={scale => patch({scale:scale/100})}/>
          {item.type === 'drawing' && <Field label="Stroke width" min={.1*item.scale} max={8*item.scale}
            value={item.pen * item.scale} change={width => patch({ pen: Math.min(8, Math.max(.1, width / item.scale)) })}/>}
        </div>
        <p className="curve-help">Width and height scale together before rotation.</p>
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
  const itemStatus = !ready || area.isEmpty() ? <div className="status warning" role="status">
    <AlertCircle/>{!view.scaled ? 'Unscaled draft' : surface.boundary === null ? 'Mark an engraving area' : 'No usable area left'}
  </div> : !templateMode && !drawing && item && (
    <div className={invalid ? 'status warning' : 'status'} role="status">
      {invalid ? <AlertCircle/> : <CheckCircle2/>}
      {invalid ? invalid.error || (invalid.layer.id === selected ? 'Crosses the engraving boundary' : title(invalid.layer)+' crosses the boundary') : 'Inside engraving area'}
    </div>
  )
  const fitStatus = <>{itemStatus}
    {!templateMode && !drawing && view.scaled &&
      <MachineStatus field={field} result={machine} editing={editingField} toggle={toggleField}/>}
  </>
  return <>
    <header>
      <div className="brand">
        <svg viewBox="0 0 36 36" width="34" height="34" aria-label="Laser engraving" role="img">
          <path fill="#192d3e" d="M10 2h16v6H10zm1 8h14l-4 7h-6zM2 28h13l3 3 3-3h13v5H2z"/>
          <path fill="none" stroke="#1479c7" strokeWidth="2.1" strokeLinecap="round" d="M18 18v9m-4-3-3-3m11 3 3-3"/>
        </svg>Engraving Studio
      </div>
      <div className="history">
        <button aria-label="Undo" disabled={!past.length || drawing || !!tools.draft} onClick={undo}><Undo2/></button>
        <button aria-label="Redo" disabled={!future.length || drawing || !!tools.draft} onClick={redo}><Redo2/></button>
      </div>
      <div className="project-actions">
        <Menu shadow="md" position="bottom-end">
          <Menu.Target><Button variant="default" size="sm" disabled={drawing} rightSection={<ChevronDown/>}>Project</Button></Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<ImagePlus/>} onClick={tools.open}>New from photo</Menu.Item>
            <Menu.Item leftSection={<FolderOpen/>} onClick={() => project.current?.click()}>Open project</Menu.Item>
            <Menu.Item leftSection={<Save/>} disabled={!!tools.draft || !!transform || !!fieldPreview} onClick={save}>Save project</Menu.Item>
            {tools.draft && <Menu.Label>Finish or cancel the current marking to save.</Menu.Label>}
          </Menu.Dropdown>
        </Menu>
        <Button size="sm" variant="default" disabled={drawing || templateMode || (!layers.length && !preview)} leftSection={<Eye/>}
          onClick={() => { setEditingField(false); setPreview(!preview) }}>{preview ? 'Exit preview' : 'Preview'}</Button>
        <ExportButtons measured={measured} surface={surface} blocked={exportBlocked} notify={setMessage}
          perLayer={field?.mode === 'perLayer'}/>
      </div>
    </header>
    {tools.input}
    <input hidden ref={project} type="file" accept=".json" aria-label="Project file" onChange={e => {
      const file = e.target.files?.[0]; if (file) void loadFile(file, 'project'); e.target.value=''
    }}/>
    <input hidden ref={upload} type="file" accept=".svg" aria-label="SVG artwork" onChange={e => {
      const file = e.target.files?.[0]; if (file) void loadFile(file,'svg'); e.target.value=''
    }}/>
    {message && <div className="notice" role="alert">{message}<Button variant="subtle" color="dark" onClick={() => setMessage('')}>Dismiss</Button></div>}
    <main>
      <aside className="library">
        {templateMode ? tools.library :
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
              <button aria-pressed={layer.id === selected} onClick={() => {select(layer.id); setPreview(false); setEditingField(false)}}>
              <Icon/><span>{title(layer)}</span>{!valid ? <AlertCircle className="warning"/> :
                machine.oversized?.has(layer.id) && <AlertCircle aria-label="Too large for one pass" className="warning"/>}</button>
              <button className="remove" aria-label={'Remove ' + title(layer)} title="Remove layer"
                onClick={() => removeLayer(layer.id)}><X/></button>
            </div>
          })}</div>
        </>}
      </aside>
      <div className="workspace">
        <div className="topline"><div><h1>{surface.photo?.name ?? 'Aero chainring'}</h1><p>{surface.photo ? view.scaled ? 'Calibrated photo' : 'Draft · Scale required' : 'PASS QUEST · 56T · Front face'}</p></div>
          {view.scaled && !preview && !drawing && !tools.draft &&
            <GuideSettings options={alignment} setOptions={setAlignment} lines={lines} change={changeGuides}/>}
          {narrow && <Button variant="default" size="xs" leftSection={<PanelRight/>} onClick={() => setDrawer(true)}>{editingField ? 'Marking field' : 'Inspector'}</Button>}
        </div>
        <Canvas key={JSON.stringify([projectSession, surface.photo?.name, surface.reference])} {...{ surface, tools, measured, selected, templateMode, preview, drawing, guides, pen, strokeWidth, select }}
          alignment={alignment} lines={lines} changeGuides={changeGuides}
          field={field} setups={machine.setups} editingField={editingField} onField={(next,done) => {
            setFieldPreview(done ? undefined : next)
            if (done && next) changeField(next)
          }}
          area={area.pathData} onTransform={(p, done) => {
            if (done && p) patch(p)
            setTransform(done ? null : p)
          }}/>
        <footer>{preview ? 'Satin metal simulation' : templateMode ? view.scaled ? 'Reference points and center' : 'Draft · Scale required' : drawing ? 'Drawing on the item' :
          editingField ? <><span className="field-key">{field ? 'Editing marking field' : 'Drag to draw a marking field'}</span>
            {narrow && <Button size="compact-xs" variant="subtle" onClick={toggleField}>Done editing</Button>}</> :
          <><Checkbox size="xs" label="Area guides" checked={guides} onChange={e => setGuides(e.currentTarget.checked)}/>
          {guides && <span className="violation">Outside area</span>}
          {field && (guides || narrow) && <span className="field-key">{narrow && machine.fit==='outside' ? 'Outside field' :
            field.mode === 'perLayer' ? 'Laser setups' : 'Marking field'}</span>}</>}
          <span className="units">{view.scaled ? 'Units · mm' : 'Provisional sizes'}</span></footer>
      </div>
      {narrow ? <Drawer opened={drawer} onClose={() => setDrawer(false)} position="right" size="min(340px, 92vw)" title="Inspector">
        <div className="inspector">{fitStatus}{inspector}</div></Drawer> :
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
