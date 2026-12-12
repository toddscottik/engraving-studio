import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { useElementSize } from '@mantine/hooks'
import { Minus, Plus, Scan, Hand, MousePointer2 } from 'lucide-react'
import { frame, type Surface } from './surface'
import { TemplateOverlay, TemplateReadout } from './TemplateOverlay'
import type { useTemplateTools } from './TemplateTools'
import photo from '../references/chainring/reference.png'
import { bendBy, penPath, resizeGraphic } from './geometry'
import type { Caption, Layer, Measured, Point, Transform } from './geometry'
import { pointer, type usePen } from './ink'
import { dragField, type MarkingField, type Setup } from './machine'
import { MachineOverlay } from './MachineField'

type Props = {
  surface: Surface
  tools: ReturnType<typeof useTemplateTools>
  area: string
  measured: Measured[]
  selected: string
  templateMode: boolean
  preview: boolean
  drawing: boolean
  guides: boolean
  pen: ReturnType<typeof usePen>
  strokeWidth: number
  field?: MarkingField
  setups?: Setup[]
  editingField: boolean
  onField: (next: MarkingField | undefined, done: boolean) => void
  select: (id: string) => void
  onTransform: (p: Transform | null, commit: boolean) => void
}
type Drag = {
  pointerId: number
  operation: 'template' | 'field' | 'pan' | 'move' | 'rotate' | 'bend' | 'resize'
  machine?: { field?: MarkingField; handle: string }
  corner?: number
  box?: Measured['localBounds']
  start: Point
  layer?: Layer
  changes?: Transform
}

function angle(p: Point, center: Point) {
  return Math.atan2(p.y - center.y, p.x - center.x) * 180 / Math.PI
}

function BendGuide({ layer, baseline, unit }: {
  layer: Caption; baseline: NonNullable<Measured['baseline']>; unit: number
}) {
  const half = Math.max(Math.abs(baseline.length) / 2, 14 * unit)
  const sign = layer.direction === 'up' ? 1 : -1
  const angle = Math.min(half / layer.radius, Math.PI - .001)
  const gap = baseline.descent + 8 * unit
  const radius = Math.max(layer.radius * .5, layer.radius - sign * gap)
  const x = layer.curved ? radius * Math.sin(angle) : half
  const y = layer.curved ? sign * radius * (1 - Math.cos(angle)) : 0
  const arc = `A${radius} ${radius} 0 ${angle > Math.PI / 2 ? 1 : 0} ${sign > 0 ? 1 : 0} ${x} ${y}`
  const line = `M${-x} ${y} ${layer.curved ? arc : 'H' + x}`
  return <g data-handle="bend" transform={`translate(0 ${gap})`} stroke="#70c1ff" fill="#fff">
    <title>Drag the guide up or down to bend the text</title>
    <path d={line} fill="none" stroke="transparent" strokeWidth={12 * unit}/>
    <path d={line} fill="none" strokeWidth={1.7 * unit}/>
    {[-1, 1].map(side => <circle key={side} cx={side * x} cy={y} r={2.6 * unit} strokeWidth={1.4 * unit}/>)}
    <circle r={5 * unit} stroke="#2387d4" strokeWidth={2 * unit}/>
    <circle r={12 * unit} fill="transparent" stroke="none"/>
  </g>
}

function resizeCursor(rotation: number, corner: number) {
  const diagonal = corner === 0 || corner === 3 ? 0 : 2
  return ['nwse-resize','ns-resize','nesw-resize','ew-resize'][(Math.round(rotation / 45) + diagonal + 8) % 4]
}

function Selection({ measured, unit }: { measured: Measured; unit: number }) {
  const { localBounds: box, layer, baseline } = measured
  if (!box) return null
  // Fixed screen padding leaves room to grab tiny marks without shifting
  // the opposite handle as thin artwork grows.
  const gap = (baseline ? 5 : 10) * unit
  const top = box.top - gap
  return <g data-layer={layer.id} transform={`translate(${layer.x} ${layer.y}) rotate(${layer.rotation})`}>
    <rect x={box.left-gap} y={top} width={box.width+2*gap} height={box.height+2*gap}
      stroke={baseline ? 'none' : '#6ebaff'} strokeWidth={unit} fill="transparent"/>
    {layer.type !== 'text' && [box.left-gap, box.right+gap, box.left-gap, box.right+gap].map((x, i) =>
      <g key={i} data-handle="resize" data-corner={i}
        style={{cursor: resizeCursor(layer.rotation, i)}}
        transform={`translate(${x} ${i < 2 ? top : box.bottom+gap}) scale(${unit})`}>
        <title>Drag to resize proportionally</title>
        <circle r="10" fill="transparent"/>
        <rect x="-4" y="-4" width="8" height="8" rx="1.5" fill="#fff" stroke="#246aa3" strokeWidth="1.5"/>
      </g>)}
    <path d={`M${box.center.x} ${top}v${-20*unit}`} stroke="#6ebaff" strokeWidth={unit}/>
    <g data-handle="rotate" transform={`translate(${box.center.x} ${top-22*unit}) scale(${unit})`}>
      <title>Drag to rotate</title>
      <circle r="17" fill="transparent"/>
      <circle r="11.5" fill="#fff" stroke="#246aa3" strokeWidth="1.5"/>
      <path d="M5 -1a5 5 0 1 0-1 4M5 -5v4H1"
        fill="none" stroke="#155c97" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
    </g>
    {layer.type === 'text' && baseline && <BendGuide layer={layer} baseline={baseline} unit={unit}/>}
  </g>
}

export function Canvas(props: Props) {
  const { area, measured, selected, templateMode, preview, drawing, guides, pen, strokeWidth, select, onTransform } = props
  const { surface, tools, field, editingField, onField } = props
  const { width,height,offset,points:holes,diameter } = frame(surface)
  const draft = templateMode ? tools.draft : null
  const polygon = draft?.mode === 'Polygon' ? draft : null
  const [hover, setHover] = useState<{ points: Point[]; point: Point } | null>(null)
  const replacingArea = polygon && polygon.exclusion === undefined && polygon.points.length > 0
  const [zoom, setZoom] = useState(1)
  const [center, setCenter] = useState({ x: 0, y: 0 })
  const [pan, setPan] = useState(false)
  const marking = !!draft
  useEffect(() => { if (marking || editingField) setPan(false) }, [marking,editingField])
  const drag = useRef<Drag | null>(null)
  useEffect(() => {
    function cancel(e: KeyboardEvent) {
      if (e.key === 'Escape' && drag.current?.machine) {
        drag.current = null
        onField(undefined,true)
      }
    }
    if (editingField) window.addEventListener('keydown',cancel)
    return () => window.removeEventListener('keydown',cancel)
  },[editingField,onField])
  const span = (surface.photo || surface.reference ? Math.max(width,height)*1.04 : 257) / zoom
  const origin = surface.photo || surface.reference ? { x:offset.x+width/2, y:offset.y+height/2 } : { x:0,y:0 }
  const hand = (pan || preview) && !drawing
  const showGuides = !preview && (guides || drawing || templateMode)
  const active = measured.find(m => m.layer.id === selected)
  const setups = props.setups ?? []
  const selectedSetup = setups.find(s => s.layers.some(m => m.layer.id === selected))
  const stage = useElementSize<HTMLDivElement>()
  const unit = span / (Math.min(stage.width, stage.height) || 600)
  // Keep the numbers legible when manually separated setups overlap.
  const labels:Point[] = []
  function labelPosition(box:Setup['bounds'], size:MarkingField) {
    const top = origin.y + center.y - stage.height * unit / 2
    const left = origin.x + center.x - stage.width * unit / 2
    if (box.center.x+size.width/2 < left || box.center.y+size.height/2 < top) return
    const label = {
      x:Math.max(box.center.x-size.width/2,left+3*unit),
      y:Math.max(box.center.y-size.height/2,top+29*unit),
    }
    const near = labels.filter(p => Math.abs(p.y-label.y) < 23*unit).sort((a,b) => a.x-b.x)
    for (const p of near) if (Math.abs(p.x-label.x) < 25*unit) label.x = p.x+26*unit
    labels.push(label)
    return label
  }
  function begin(e: PointerEvent<SVGSVGElement>) {
    if (e.button !== 0 || drag.current) return
    setHover(null)
    const target = e.target as Element
    if (editingField && !pan && (!field || target.closest('[data-machine]'))) {
      const handle = target.closest('[data-grip]')?.getAttribute('data-grip') ?? 'move'
      drag.current = { pointerId:e.pointerId, operation:'field', start:pointer(e), machine:{ field,handle } }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    if (templateMode && !pan && tools.gesture.begin(target,pointer(e),unit)) {
      drag.current = { pointerId:e.pointerId, operation:'template', start:pointer(e) }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    const id = target.closest('[data-layer]')?.getAttribute('data-layer')
    const hit = editingField ? undefined : measured.find(m => m.layer.id === id)
    const layer = hit?.layer
    const grip = target.closest('[data-handle]')
    const handle = grip?.getAttribute('data-handle')
    const operation = hand || !layer ? 'pan' : handle === 'rotate' || handle === 'bend' || handle === 'resize' ? handle : 'move'
    if (layer && !hand) select(layer.id)
    drag.current = { pointerId: e.pointerId, operation, layer, start: pointer(e),
      box: hit?.localBounds, corner: Number(grip?.getAttribute('data-corner')) }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current
    if (!d && polygon?.points.length && !pan && e.pointerType !== 'touch') {
      const point = pointer(e)
      const inside = point.x >= offset.x && point.x <= offset.x + width &&
        point.y >= offset.y && point.y <= offset.y + height
      setHover(inside && !(e.target as Element).closest('[data-grip]') ? { points:polygon.points, point } : null)
      return
    }
    if (!d || d.pointerId !== e.pointerId) return
    const p = pointer(e)
    if (d.operation === 'template') return tools.gesture.update(p,false)
    const dx = p.x - d.start.x, dy = p.y - d.start.y
    if (d.machine) {
      onField(Math.hypot(dx,dy) < 2*unit ? undefined : dragField(d.machine.field,d.machine.handle,d.start,p),false)
      return
    }
    const { layer } = d
    if (d.operation === 'pan' || !layer) {
      setCenter({ x: center.x - dx, y: center.y - dy })
      return
    }
    if (d.operation === 'resize' && layer.type !== 'text' && d.box && d.corner !== undefined) {
      d.changes = resizeGraphic(layer, d.box, d.corner, { x:dx, y:dy })
    } else if (d.operation === 'rotate') {
      const degrees = layer.rotation + angle(p, layer) - angle(d.start, layer)
      d.changes = { rotation: Math.round(((degrees + 900) % 360 - 180) * 10) / 10 }
    } else if (d.operation === 'bend' && layer.type === 'text') {
      const radians = layer.rotation * Math.PI / 180
      d.changes = bendBy(layer, (dx * Math.sin(radians) - dy * Math.cos(radians)) / unit)
    } else {
      const limit = (n: number) => Math.max(-10000, Math.min(10000, Math.round(n * 10) / 10))
      d.changes = { x: limit(layer.x + dx), y: limit(layer.y + dy) }
    }
    onTransform(d.changes, false)
  }
  function finish(e: PointerEvent<SVGSVGElement>) {
    if (drag.current?.pointerId !== e.pointerId) return
    const { machine,start } = drag.current
    if (machine) {
      const p = pointer(e)
      const moved = e.type === 'pointerup' && Math.hypot(p.x-start.x,p.y-start.y) >= 2*unit
      onField(moved ? dragField(machine.field,machine.handle,start,p) : undefined,true)
    }
    if (drag.current.operation === 'template') tools.gesture.finish(pointer(e),e.type !== 'pointerup')
    if (drag.current.changes) onTransform(e.type === 'pointerup' ? drag.current.changes : null, true)
    drag.current = null
  }
  function fit() { setZoom(1); setCenter({ x: 0, y: 0 }); setPan(false) }
  const controls = { onPointerDown: begin, onPointerMove: move, onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish }
  return <section className="work">
    <div className="stage" ref={stage.ref}>
      <svg className={drawing || ((draft || (editingField && !field)) && !pan) ? 'drawing' : hand ? 'hand' : 'selecting'} aria-label="Engraving canvas"
        onPointerLeave={() => setHover(null)}
        onDoubleClick={polygon && !pan ? tools.finishPolygon : undefined}
        data-redraw={templateMode && surface.boundary && surface.boundary.kind !== 'Polygon' && !pan ? true : undefined}
        viewBox={[center.x + origin.x - span / 2, center.y + origin.y - span / 2, span, span].join(' ')}
        {...(drawing ? pen.events : controls)}>
        <defs>
          <pattern id="overflow" patternUnits="userSpaceOnUse" width="1.5" height="1.5">
            <rect width="1.5" height="1.5" fill="#d94221"/>
            <path d="M0 1.5L1.5 0" stroke="#ffd8b6" strokeWidth=".55"/>
          </pattern>
          <mask id="excess" maskUnits="userSpaceOnUse" x="-10000" y="-10000" width="20000" height="20000">
            <rect x="-10000" y="-10000" width="20000" height="20000" fill="white"/><path d={area} fill="black"/>
          </mask>
          <filter id="etched" colorInterpolationFilters="sRGB" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency=".8 3.2" numOctaves="2" seed="12"/>
            <feColorMatrix type="matrix" values=".6 0 0 0 .56  .6 0 0 0 .56  .6 0 0 0 .56  0 0 0 0 1"/>
            <feBlend in2="SourceGraphic" mode="multiply"/>
            <feComposite in2="SourceAlpha" operator="in"/>
          </filter>
        </defs>
        <image href={surface.photo?.src ?? photo} x={offset.x} y={offset.y} width={width} height={height} />
        {showGuides && <g pointerEvents="none">
          {!replacingArea && <path d={area} fill="#60afff" fillOpacity=".095" stroke="#64b1fa" strokeWidth={1.2*unit}/>}
          {templateMode && diameter && <circle r={diameter / 2} fill="none" stroke="#4991ce" strokeWidth={unit} strokeDasharray={4*unit}/>}
          {templateMode && holes.length === 2 && <line x1={holes[0].x} x2={holes[1].x} y1={holes[0].y} y2={holes[1].y} stroke="#3183ce" strokeWidth={unit}/>}
          {holes.map((p, i) => <g key={i} data-hole={i} transform={`translate(${p.x} ${p.y}) scale(${unit * 3})`}>
            <circle r="1.25" fill="white" stroke="#4285bd" strokeWidth=".4"/>
            <circle r=".45" fill="#246fae"/>
          </g>)}
          <path data-origin="" d="M-2.6 0H2.6 M0 -2.6V2.6" stroke="#347ab2" strokeWidth=".42" transform={`scale(${unit * 3})`}/>
        </g>}
        {templateMode && <TemplateOverlay tools={tools} unit={unit}
          cursor={hover && hover.points === polygon?.points && !pan ? hover.point : undefined}/>}
        {!templateMode && <g filter={preview ? 'url(#etched)' : undefined}>
          {measured.map(({ layer, paths, outside }) =>
            <g key={layer.id} data-layer={layer.id} fill={layer.color}>
              {paths.map((d, i) => <path key={i} d={d}/>)}
              {!preview && outside.map((d, i) => <path key={'o'+i} data-crossing="" d={d} fill="url(#overflow)"/>)}
            </g>)}
          {drawing && pen.lines.map((line, i) => <g key={i}>
            <path d={penPath(line, strokeWidth)} fill="white"/>
            <path d={penPath(line, strokeWidth)} fill="url(#overflow)" mask="url(#excess)"/>
          </g>)}
        </g>}
        {field && showGuides && !templateMode && (field.mode === 'perLayer' ? <>
          {setups.map((setup,i) => <MachineOverlay key={i} number={i+1} unit={unit}
            label={labelPosition(setup.bounds,field)}
            field={{...field,x:setup.bounds.center.x,y:setup.bounds.center.y}}
            active={setup === selectedSetup} warning={!setup.fits}
            editing={editingField && !hand && setup === selectedSetup}/>)}
          {!selectedSetup && active?.bounds && <MachineOverlay unit={unit} warning
            field={{...field,x:active.bounds.center.x,y:active.bounds.center.y}} editing={editingField && !hand}/>}
        </> : <MachineOverlay field={field} unit={unit} editing={editingField && !hand}/>)}
        {active && !templateMode && !hand && !drawing && !editingField && <Selection measured={active} unit={unit}/>}
      </svg>
      {templateMode && tools.gesture.preview && <TemplateReadout tools={tools} unit={unit}
        origin={{ x:origin.x+center.x, y:origin.y+center.y }}/>}
    </div>
    <div className="viewport">
      {!drawing && !preview && <>
        <button aria-label={draft ? 'Draw shape' : templateMode ? 'Select shape' : 'Select artwork'} aria-pressed={!pan} onClick={() => setPan(false)}><MousePointer2/></button>
        <button aria-label="Pan view" aria-pressed={pan} onClick={() => setPan(true)}><Hand/></button><i/>
      </>}
      <button aria-label="Zoom out" disabled={zoom <= .5} onClick={() => setZoom(Math.max(.5, zoom - .25))}><Minus/></button>
      <span>{Math.round(zoom * 100)}%</span>
      <button aria-label="Zoom in" disabled={zoom >= 5} onClick={() => setZoom(Math.min(5, zoom + .25))}><Plus/></button>
      <i/><button aria-label="Fit item" onClick={fit}><Scan/></button>
    </div>
  </section>
}
