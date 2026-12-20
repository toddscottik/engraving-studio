import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { Button, Checkbox } from '@mantine/core'
import type { Measured } from '../geometry/geometry'
import { layerTitle } from '../editor/artwork/layers'
import type { checkField, MarkingField } from '../editor/machine/machine'
import { MachineStatus } from '../editor/machine/MachineField'

type StatusProps = {
  scaled: boolean
  templateMode: boolean
  drawing: boolean
  editingField: boolean
  field?: MarkingField
  machine: ReturnType<typeof checkField>
  toggleField: () => void
}
type PlacementProps = StatusProps & {
  missingBoundary: boolean
  emptyArea: boolean
  active?: Measured
  invalid?: Measured
}
export function EditorStatus({
  scaled,
  templateMode,
  drawing,
  editingField,
  field,
  machine,
  toggleField,
  missingBoundary,
  emptyArea,
  active,
  invalid,
}: PlacementProps) {
  const itemStatus =
    !scaled || missingBoundary || emptyArea ? (
      <div className="status warning" role="status">
        <AlertCircle />
        {!scaled ? 'Unscaled draft' : missingBoundary ? 'Mark an engraving area' : 'No usable area left'}
      </div>
    ) : (
      !templateMode &&
      !drawing &&
      active && (
        <div className={invalid ? 'status warning' : 'status'} role="status">
          {invalid ? <AlertCircle /> : <CheckCircle2 />}
          {invalid
            ? invalid.error ||
              (invalid.layer.id === active.layer.id
                ? 'Crosses the engraving boundary'
                : layerTitle(invalid.layer) + ' crosses the boundary')
            : 'Inside engraving area'}
        </div>
      )
    )
  return (
    <>
      {itemStatus}
      {!templateMode && !drawing && scaled && (
        <MachineStatus field={field} result={machine} editing={editingField} toggle={toggleField} />
      )}
    </>
  )
}

type FooterProps = StatusProps & {
  narrow: boolean
  guides: boolean
  setGuides: (visible: boolean) => void
  preview: boolean
}

export function EditorFooter({
  scaled,
  templateMode,
  drawing,
  editingField,
  field,
  machine,
  toggleField,
  narrow,
  guides,
  setGuides,
  preview,
}: FooterProps) {
  return (
    <footer>
      {preview ? (
        'Satin metal simulation'
      ) : templateMode ? (
        scaled ? (
          'Reference points and center'
        ) : (
          'Draft · Scale required'
        )
      ) : drawing ? (
        'Drawing on the item'
      ) : editingField ? (
        <>
          <span className="field-key">
            {field ? 'Editing marking field' : 'Drag to draw a marking field'}
          </span>
          {narrow && (
            <Button size="compact-xs" variant="subtle" onClick={toggleField}>
              Done editing
            </Button>
          )}
        </>
      ) : (
        <>
          <Checkbox
            size="xs"
            label="Area guides"
            checked={guides}
            onChange={(e) => setGuides(e.currentTarget.checked)}
          />
          {guides && <span className="violation">Outside area</span>}
          {field && (guides || narrow) && (
            <span className="field-key">
              {narrow && machine.fit === 'outside'
                ? 'Outside field'
                : field.mode === 'perLayer'
                  ? 'Laser setups'
                  : 'Marking field'}
            </span>
          )}
        </>
      )}
      <span className="units">{scaled ? 'Units · mm' : 'Provisional sizes'}</span>
    </footer>
  )
}
