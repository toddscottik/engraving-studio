import React, { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Checkbox, MantineProvider, Modal, NumberInput, SegmentedControl, TextInput, createTheme } from '@mantine/core';
import { Aperture, Eye, ImagePlus, Layers, Minus, Pencil, Plus, Scan, Signature, Trash2, Type, Undo2, Upload } from 'lucide-react';
import '@mantine/core/styles.css';
import './workspace.css';
import photo from '../../../references/chainring/reference.png';
import template from '../../../references/chainring/template.json';

const { calibration, proposedArea } = template;
const mm = calibration.estimatedMmPerPixel;
const kinds = { drawing: Pencil, signature: Signature, text: Type, image: ImagePlus };
const sampleInk = 'M2 32 C14 29 24 11 31 5 C33 3 32 9 28 20 L21 36 M11 25 Q27 21 37 22 M31 31 C42 16 49 6 46 7 C40 12 31 30 35 31 Q38 31 43 26 Q39 34 46 29 L52 24 Q47 34 56 28 Q62 23 62 26 Q60 31 68 28 Q86 22 107 20 M32 38 Q70 31 102 30';
const initialItems = [
  { id: 'caption', kind: 'text', layout:'Straight', label: 'ALPINE CLUB', x: 0, y: -85, size: 9, radius: 85, angle: 0 },
  { id: 'ink', kind: 'signature', label: 'Signature', x: 0, y: -76, width: 25, angle: -4, box: [0, 0, 110, 40], strokes: [sampleInk], pen: 1.8 },
];
let serial = 0;
const key = () => 'item-' + ++serial;
const polar = (r, a) => [r * Math.sin(a*Math.PI/180), -r * Math.cos(a*Math.PI/180)].join(' ');
function sector(inner, outer, angle) {
  return 'M' + polar(outer,angle-60) + ' A' + [outer,outer,0,0,1].join(' ') + ' ' + polar(outer,angle+60) +
    ' L' + polar(inner,angle+60) + ' A' + [inner,inner,0,0,0].join(' ') + ' ' + polar(inner,angle-60) + ' Z';
}
function NumberField({ label, value, change, suffix, min = -300, max = 300 }) {
  return <NumberInput size="sm" label={label} value={value} suffix={suffix} min={min} max={max} decimalScale={1}
    onChange={v => { if (typeof v === 'number' && v >= min && v <= max) change(v); }} />;
}
function Ink({ item, color = 'currentColor' }) {
  return item.strokes.map((d,i) => <path key={i} d={d} stroke={color} fill="none" strokeWidth={item.pen} strokeLinecap="round" strokeLinejoin="round"/>);
}
function Artwork({ item, preview }) {
  if (item.kind === 'text') {
    const r = item.radius;
    const curved = item.layout === 'Curved';
    return <>{curved && <defs><path id={'arc-'+item.id} d={`M ${-r} ${r} A ${r} ${r} 0 0 1 ${r} ${r}`}/></defs>}
      <text fill="white" fontFamily="Arial,sans-serif" fontWeight="600" fontSize={item.size} letterSpacing=".35" textAnchor="middle">
        {curved ? <textPath href={'#arc-'+item.id} startOffset="50%">{item.label}</textPath> : item.label}</text></>;
  }
  const [left, top, w, h] = item.box;
  const height = item.width*h/w;
  return <svg x={-item.width/2} y={-height/2} width={item.width} height={height} viewBox={[left,top,w,h].join(' ')} overflow="visible">
    {item.kind === 'image' ? <image href={item.url} width={w} height={h} filter={preview && item.paperBackground?'url(#paper-to-ink)':undefined}/> : <Ink item={item} color="white"/>}
  </svg>;
}
function point(event, svg) {
  return new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
}
function strokePath(points) {
  return points.length === 1 ? `M${points[0]} l0.01 0` : 'M'+points.join(' L');
}
function inkGeometry(lines, pen) {
  let l=Infinity, r=-Infinity, t=Infinity, b=-Infinity;
  for (const stroke of lines) for (const [x,y] of stroke) {
    l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=Math.max(b,y);
  }
  const width=r-l+pen, height=b-t+pen;
  return {x:(l+r)/2, y:(t+b)/2, box:[l-pen/2,t-pen/2,width,height], width, strokes:lines.map(strokePath), pen};
}
function SignaturePad({ close, place }) {
  const [lines, setLines] = useState([]);
  const active = useRef(null);
  function start(e) {
    if (active.current !== null || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    active.current = e.pointerId;
    const {x,y} = point(e,e.currentTarget);
    setLines(old => [...old,[[x,y]]]);
  }
  function move(e) {
    if (active.current !== e.pointerId) return;
    const {x,y} = point(e,e.currentTarget);
    setLines(old => [...old.slice(0,-1),[...old.at(-1),[x,y]]]);
  }
  function finish() {
    const {box,strokes,pen}=inkGeometry(lines,2.6);
    place({ kind:'signature', label:'Handwritten signature', box,strokes,pen,width:32 });
    close();
  }
  return <Modal opened onClose={close} title="Draw signature" size="lg" centered>
    <p className="hint">Sign with your mouse, pen, or finger. You can move the finished signature on the chainring.</p>
    <svg aria-label="Signature pad" className="pad" viewBox="0 0 500 190" onPointerDown={start} onPointerMove={move}
      onLostPointerCapture={()=>{active.current=null;}}>
      <path d="M25 145 H475" stroke="#bcc6ce" strokeDasharray="4 5" />
      {lines.map((l,i)=><path key={i} d={strokePath(l)} fill="none" stroke="#202832" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/>)}
    </svg>
    <div className="modal-actions"><Button variant="subtle" color="dark" disabled={!lines.length} onClick={()=>setLines(v=>v.slice(0,-1))} leftSection={<Undo2 size={16}/>}>Undo stroke</Button>
      <Button disabled={!lines.length} onClick={finish}>Place signature</Button></div>
  </Modal>;
}
function App() {
  const [items,setItems] = useState(initialItems), [selected,select] = useState('caption');
  const [mode,setMode] = useState('Artwork'), [pad,setPad] = useState(false), [preview,setPreview] = useState(false);
  const [zoom,setZoom] = useState(1), [inner,setInner] = useState(proposedArea.innerRadiusMm), [outer,setOuter] = useState(proposedArea.outerRadiusMm);
  const [guides,setGuides] = useState(true), [error,setError] = useState(''), [bounds,setBounds] = useState(null);
  const [sectorAngle,setSectorAngle]=useState(0), [pen,setPen]=useState(.9), [drawing,setDrawing]=useState(false), [lines,setLines]=useState([]);
  const inStroke=useRef(null);
  const svg = useRef(null), file = useRef(null), drag = useRef(null), group = useRef(null);
  const item = items.find(v=>v.id===selected), area=sector(inner,outer,sectorAngle);
  const selectedKind = item ? kinds[item.kind] : Layers;
  function update(id,values) { setItems(v=>v.map(o=>o.id===id?{...o,...values}:o)); }
  function add(data) {
    const radius=(inner+outer)/2, radians=sectorAngle*Math.PI/180;
    const obj = { id:key(), x:+(radius*Math.sin(radians)).toFixed(1), y:+(-radius*Math.cos(radians)).toFixed(1), angle:0, ...data };
    setItems(v=>[...v,obj]); select(obj.id); setMode('Artwork'); setPreview(false); setError('');
  }
  function finishDrawing() {
    if(lines.length) add({kind:'drawing',label:'Freehand drawing',...inkGeometry(lines,pen)});
    setLines([]);setDrawing(false);inStroke.current=null;
  }
  function beginStroke(e) {
    if(!drawing || inStroke.current!==null || e.button!==0) return;
    svg.current.setPointerCapture(e.pointerId);
    inStroke.current=e.pointerId;
    const p=point(e,svg.current);
    setLines(old=>[...old,[[p.x,p.y]]]);
  }
  async function upload(f) {
    if(!f) return;
    try {
      if(!/\.(svg|png|jpe?g)$/i.test(f.name)) throw Error('Choose an SVG, PNG, or JPEG image.');
      const url = await new Promise((ok,fail)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(f);});
      const img = new Image(); img.src=url; await img.decode();
      if(!img.naturalWidth || !img.naturalHeight) throw Error();
      const sample=document.createElement('canvas'); sample.width=sample.height=16;
      const ctx=sample.getContext('2d');ctx.drawImage(img,0,0,16,16);
      const rgba=ctx.getImageData(0,0,16,16).data;
      const whiteCorner=[0,15,240,255].every(i=>rgba.slice(i*4,i*4+4).every(n=>n>235));
      add({kind:'image',label:f.name,url,width:35,paperBackground:whiteCorner,box:[0,0,img.naturalWidth,img.naturalHeight]});
    } catch(e) { setError(e.message?.startsWith('Choose')?e.message:'This file could not be opened as an image.'); }
  }
  function begin(e,obj) {
    if(mode!=='Artwork'||preview||drawing||e.button!==0) return;
    const p=point(e,svg.current);
    select(obj.id); drag.current={id:obj.id,dx:p.x-obj.x,dy:p.y-obj.y,pointer:e.pointerId};
    svg.current.setPointerCapture(e.pointerId);
  }
  function move(e) {
    if(drawing && inStroke.current===e.pointerId) {
      const p=point(e,svg.current);
      setLines(old=>[...old.slice(0,-1),[...old.at(-1),[p.x,p.y]]]);return;
    }
    const d=drag.current;
    if(!d||d.pointer!==e.pointerId) return;
    const p=point(e,svg.current);
    update(d.id,{x:Math.round((p.x-d.dx)*10)/10,y:Math.round((p.y-d.dy)*10)/10});
  }
  useLayoutEffect(()=>{
    if(!group.current || !item) {setBounds(null);return;}
    const b=group.current.getBBox(); setBounds({x:b.x-1.6,y:b.y-1.6,w:b.width+3.2,h:b.height+3.2});
  },[item,preview,mode]);
  const visibleGuides=!preview && guides;
  const span=277/zoom;
  const setNum=(name)=>(v)=>update(selected,{[name]:v});
  const tools=[
    [Pencil,'Draw on item','Sketch directly on the face',()=>{setDrawing(true);setPreview(false);setGuides(true);}],
    [Type,'Add text','Straight or curved lettering',()=>add({kind:'text',layout:'Straight',label:'Your caption',size:8,radius:85})],
    [Signature,'Signature pad','Sign separately, then place',()=>setPad(true)],
    [Upload,'Upload artwork','SVG, PNG, or JPEG',()=>file.current.click()]
  ];
  return <>
    <header><div className="brand"><Aperture size={26}/>Engraving Studio</div><span className="crumb">/</span><span className="project">Chainring study</span>
      {mode==='Artwork' && <Button className="preview" size="compact-sm" variant={preview?'filled':'default'} leftSection={<Eye size={16}/>} onClick={()=>{if(drawing)finishDrawing();setPreview(!preview);}}>{preview?'Exit preview':'Engraved preview'}</Button>}</header>
    <main>
      <aside className="library">{mode==='Template'?<><h2>Reference item</h2><p className="hint">PASS QUEST 56T<br/>Front face · 110 mm bolt circle</p></>:<><h2>Artwork tools</h2>
        <div className="tools">{tools.map(([Icon,title,sub,click])=><button key={title} aria-pressed={Icon===Pencil?drawing:undefined} onClick={()=>{if(drawing && Icon!==Pencil)finishDrawing();click();}}><Icon size={20}/><span><b>{title}</b><small>{sub}</small></span><Plus size={14}/></button>)}</div>
        <input hidden ref={file} type="file" accept=".svg,.png,.jpg,.jpeg" aria-label="Artwork file" onChange={e=>{upload(e.target.files[0]);e.target.value='';}}/>
        {error && <p role="alert">{error}</p>}
        <h3 className="layer-heading"><Layers size={15}/>Layers <span>{items.length}</span></h3>
        <div className="layers">{[...items].reverse().map(o=>{const Icon=kinds[o.kind];return <button key={o.id} aria-pressed={!drawing&&o.id===selected} onClick={()=>{if(drawing)finishDrawing();select(o.id);setMode('Artwork');setPreview(false);}}><Icon size={16}/><span>{o.label||'Empty caption'}</span></button>;})}</div></>}
      </aside>
      <section className="surface"><div className="object-head"><div><p>PASS QUEST</p><h1>Aero chainring</h1></div><span>56T · 110 BCD</span></div>
        <div className={drawing?'drawing pen-active':'drawing'}>
          <svg ref={svg} aria-label="Chainring engraving canvas" viewBox={[-span/2,-span/2,span,span].join(' ')} onPointerDown={beginStroke} onPointerMove={move} onLostPointerCapture={()=>{drag.current=null;inStroke.current=null;}}>
            <defs><pattern id="hatch" patternUnits="userSpaceOnUse" width="2" height="2"><rect width="2" height="2" fill="#aa361e"/><path d="M0 2 L2 0" stroke="#ffbb91" strokeWidth=".8"/></pattern>
              <mask id="outside" maskUnits="userSpaceOnUse" x="-500" y="-500" width="1000" height="1000"><rect x="-500" y="-500" width="1000" height="1000" fill="white"/><path d={area} fill="black"/></mask>
              <mask id="ink-mask" style={{maskType:'alpha'}} maskUnits="userSpaceOnUse" x="-500" y="-500" width="1000" height="1000"><use href="#objects"/></mask>
              <clipPath id="allowed-face"><path d={area}/></clipPath>
              <filter id="paper-to-ink" colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  -.2126 -.7152 -.0722 0 1"/><feComposite in2="SourceAlpha" operator="in"/></filter>
              <filter id="satin-mark" filterUnits="userSpaceOnUse" x="-130" y="-130" width="260" height="260" colorInterpolationFilters="sRGB">
                <feTurbulence type="fractalNoise" baseFrequency=".8 3.2" numOctaves="2" seed="12"/>
                <feColorMatrix type="matrix" values=".4 0 0 0 .45  .39 0 0 0 .46  .36 0 0 0 .46  0 0 0 0 1"/>
                <feComposite in2="SourceAlpha" operator="in" result="metal"/>
                <feOffset in="SourceAlpha" dx=".13" dy=".2" result="offset"/>
                <feComposite in="SourceAlpha" in2="offset" operator="out" result="edge"/>
                <feFlood floodColor="#4c4a46"/><feComposite in2="edge" operator="in"/>
                <feMerge><feMergeNode in="metal"/><feMergeNode/></feMerge>
              </filter></defs>
            <image href={photo} x={-calibration.fittedCenterPx[0]*mm} y={-calibration.fittedCenterPx[1]*mm} width={1600*mm} height={1600*mm}/>
            {visibleGuides && <path d={area} stroke="#659cde" strokeWidth=".38" fill="#578ed3" fillOpacity=".095"/>}
            {mode==='Template' && !preview && Object.values(calibration.holeCentersPx).map(([x,y])=><circle key={x} cx={(x-calibration.fittedCenterPx[0])*mm} cy={(y-calibration.fittedCenterPx[1])*mm} r="1" fill="#296bb9"/>)}
            {mode==='Artwork' && <g clipPath={preview?'url(#allowed-face)':undefined}><g id="objects" filter={preview?'url(#satin-mark)':undefined}>{items.map(o=><g key={o.id} transform={`translate(${o.x} ${o.y}) rotate(${o.angle})`} onPointerDown={e=>begin(e,o)} className="art" data-object={o.id}>
              <g ref={o.id===selected?group:null}><Artwork item={o} preview={preview}/></g>
            </g>)}{drawing && <Ink item={{strokes:lines.map(strokePath),pen}} color="white"/>}</g></g>}
            {visibleGuides && mode==='Artwork' && <g mask="url(#outside)" pointerEvents="none"><rect x="-500" y="-500" width="1000" height="1000" fill="url(#hatch)" mask="url(#ink-mask)"/></g>}
            {item && bounds && mode==='Artwork' && !preview && !drawing && <g transform={`translate(${item.x} ${item.y}) rotate(${item.angle})`} onPointerDown={e=>begin(e,item)} className="selection">
              <rect x={bounds.x} y={bounds.y} width={bounds.w} height={bounds.h} fill="transparent" stroke="#71b4ff" strokeWidth=".35"/>
              {[[0,0],[1,0],[0,1],[1,1]].map(([x,y])=><circle key={x+','+y} cx={bounds.x+x*bounds.w} cy={bounds.y+y*bounds.h} r=".6" fill="white" stroke="#2568ba" strokeWidth=".3"/>)}
            </g>}
          </svg>
          {drawing && <div className="pen-bar"><Pencil size={16}/><span>Freehand</span><Button variant="default" size="compact-sm" disabled={!lines.length} onClick={()=>setLines(v=>v.slice(0,-1))}>Undo stroke</Button><Button size="compact-sm" onClick={finishDrawing}>Done drawing</Button></div>}
          <div className="view-tools"><button aria-label="Zoom out" disabled={zoom<=.6} onClick={()=>setZoom(z=>Math.max(.6,z-.2))}><Minus size={16}/></button><span>{Math.round(zoom*100)}%</span><button aria-label="Zoom in" disabled={zoom>=2} onClick={()=>setZoom(z=>Math.min(2,z+.2))}><Plus size={16}/></button><button aria-label="Fit chainring" onClick={()=>setZoom(1)}><Scan size={16}/></button></div>
        </div><div className="foot">{preview?<span>Satin metal preview · inside the engraving area</span>:visibleGuides?<><span className="legend">Engraving area</span>{mode==='Artwork'&&<span className="legend outside">Outside area</span>}</>:null}<span className="unit">Units · mm</span></div>
      </section>
      <aside className="inspector"><div className="side-title"><h2>Inspector</h2></div>
      <SegmentedControl fullWidth aria-label="Inspector mode" data={['Artwork','Template']} value={mode} onChange={v=>{if(drawing)finishDrawing();setMode(v);setPreview(false);if(v==='Template')setGuides(true);}}/>
      {mode==='Template'?<><h3>Engraving sector</h3><div className="fields">
        <NumberField label="Inner radius" value={inner} min={1} max={outer-1} suffix=" mm" change={setInner}/>
        <NumberField label="Outer radius" value={outer} min={inner+1} max={116} suffix=" mm" change={setOuter}/>
        <NumberField label="Sector rotation" value={sectorAngle} min={-180} max={180} suffix="°" change={setSectorAngle}/></div>
        <h3>Calibration</h3><p className="hint">Four mounting holes on a 110 mm bolt circle.</p></>:
        drawing?<><h3>Freehand drawing</h3><p className="hint">Draw on the item with your mouse, pen, or finger. Lift between strokes, then choose Done drawing.</p><NumberField label="Stroke width" value={pen} min={.1} max={5} suffix=" mm" change={setPen}/></>:
        item?<><div className="item-head">{React.createElement(selectedKind,{size:23})}<h3>{{text:'Text',drawing:'Freehand drawing',signature:'Signature',image:'Uploaded artwork'}[item.kind]}</h3></div>
        {item.kind==='text'?<><TextInput label="Caption" value={item.label} onChange={e=>update(selected,{label:e.target.value})}/><div className="layout-field"><span>Text path</span><SegmentedControl fullWidth aria-label="Text path" data={['Straight','Curved']} value={item.layout} onChange={layout=>update(selected,{layout})}/></div></>:<div className="swatch">
          {item.kind==='image'?<img src={item.url} alt={item.label}/>:<svg viewBox={item.box.join(' ')} aria-label="Signature preview"><Ink item={item}/></svg>}</div>}
        <h3>Placement</h3><div className="fields"><NumberField label="X position" suffix=" mm" value={item.x} change={setNum('x')}/><NumberField label="Y position" suffix=" mm" value={item.y} change={setNum('y')}/>
          {item.kind==='text'?<NumberField label="Text size" min={1} max={40} suffix=" mm" value={item.size} change={setNum('size')}/>:<NumberField label="Width" min={1} max={160} suffix=" mm" value={item.width} change={setNum('width')}/>}
          <NumberField label="Rotation" min={-360} max={360} suffix="°" value={item.angle} change={setNum('angle')}/>
          {item.kind==='text' && item.layout==='Curved' && <NumberField label="Baseline radius" min={15} max={200} suffix=" mm" value={item.radius} change={setNum('radius')}/>}</div>
        <p className="hint">Drag the selected artwork to position it on the face.</p>
        <Button size="compact-sm" variant="subtle" color="dark" leftSection={<Trash2 size={15}/>} onClick={()=>{const rest=items.filter(o=>o.id!==selected);setItems(rest);select(rest.at(-1)?.id);}}>Remove layer</Button>
        </>:<p className="hint">Choose a tool to add your first layer.</p>}
        <div className="overlays"><Checkbox label="Show area guides" checked={guides} onChange={e=>{setGuides(e.currentTarget.checked);setPreview(false);}}/></div>
      </aside>
    </main>
    {pad && <SignaturePad close={()=>setPad(false)} place={add}/>}
  </>;
}
const theme=createTheme({primaryColor:'blue',defaultRadius:'sm',fontFamily:'"Segoe UI", Arial, sans-serif'});
createRoot(document.getElementById('root')).render(<MantineProvider theme={theme}><App/></MantineProvider>);
