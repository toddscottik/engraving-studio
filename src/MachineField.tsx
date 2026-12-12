import { useState } from 'react'
import { Button, NumberInput } from '@mantine/core'
import { AlertCircle, CheckCircle2, Scan } from 'lucide-react'
import { Field } from './Field'
import { boxPoint, corners } from './templateGeometry'
import { fieldSchema, type MarkingField, type checkField } from './machine'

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
  return <div className="machine-status" data-fit={fit}>
    <span role="status"><Icon/>{fit === 'inside' ? 'Fits marking field' :
      fit === 'outside' ? 'Outside marking field' : 'Machine fit unknown'}</span>
    <Button size="compact-xs" variant="subtle" aria-expanded={editing} onClick={toggle}>
      {editing ? 'Done' : field ? 'Edit field' : 'Set up'}
    </Button>
  </div>
}

export function MachineSettings({ field, result, change }: {
  field?: MarkingField; result: Result; change: (field?: MarkingField) => void
}) {
  const [width,setWidth] = useState<number|string>('')
  const [height,setHeight] = useState<number|string>('')
  const box = result.box
  const center = { x:box?.center.x ?? 0, y:box?.center.y ?? 0 }
  const input = fieldSchema.safeParse({ width,height,...center })
  return <div className="machine-settings">
    <h2>Laser marking field</h2>
    <p>{field ? 'Move the dashed rectangle or drag its corners. The center is measured from the item origin.'
      : 'Drag a rectangle on the item or enter the area your laser can reach in one setup.'}</p>
    {field ? <>
      <div className="fields">
        <Field label="Field width" value={field.width} min={.01} change={width => change({...field,width})} commitOnBlur/>
        <Field label="Field height" value={field.height} min={.01} change={height => change({...field,height})} commitOnBlur/>
        <Field label="Center X" value={field.x} change={x => change({...field,x})} commitOnBlur/>
        <Field label="Center Y" value={field.y} change={y => change({...field,y})} commitOnBlur/>
      </div>
      <Button fullWidth size="xs" variant="default" disabled={!box}
        onClick={() => change({...field,...center})}>Center on artwork</Button>
      <Button fullWidth size="xs" mt="xs" variant="subtle" color="red" onClick={() => change()}>Remove field</Button>
    </> : <>
      <div className="fields">
        <NumberInput label="Field width" suffix=" mm" min={.01} max={10000} decimalScale={2} value={width} onChange={setWidth}/>
        <NumberInput label="Field height" suffix=" mm" min={.01} max={10000} decimalScale={2} value={height} onChange={setHeight}/>
      </div>
      <Button fullWidth size="xs" disabled={!input.success} onClick={() => input.success && change(input.data)}>Add field</Button>
    </>}
    {box && <p className="machine-size">Artwork spans {+box.width.toFixed(2)} × {+box.height.toFixed(2)} mm.</p>}
    {result.fit === 'outside' && <p className="warning">{result.exceeds
      ? 'The artwork is larger than this field. Check the setup before using the exported files.'
      : 'The artwork fits if you adjust its position or the fixture.'}</p>}
    <p className="curve-help">This check covers laser reach only. Verify clearance for the item and fixture separately.</p>
  </div>
}

export function MachineOverlay({ field, unit, editing }: {
  field: MarkingField; unit: number; editing: boolean
}) {
  const {x,y,width,height} = field
  const rect = { x:x-width/2, y:y-height/2, width,height }
  return <g data-machine="" pointerEvents={editing ? 'auto' : 'none'} fill="none">
    <rect {...rect} stroke="#301f52" strokeWidth={3*unit} strokeDasharray={6*unit} />
    <rect {...rect} stroke="#d3b1ff" strokeWidth={1.6*unit} strokeDasharray={6*unit} />
    {editing && <>
      <rect {...rect} fill="#b68aff12" stroke="transparent" strokeWidth={9*unit} cursor="move">
        <title>Move marking field</title>
      </rect>
      {corners.map(id => {
        const p = boxPoint(field,id)
        return <g key={id} data-grip={id} transform={`translate(${p.x} ${p.y}) scale(${unit})`}>
          <title>Resize marking field</title>
          <circle r="10" fill="transparent"/>
          <rect x="-4" y="-4" width="8" height="8" fill="white" rx="1" stroke="#7641b8" strokeWidth="2"/>
        </g>
      })}
    </>}
  </g>
}
