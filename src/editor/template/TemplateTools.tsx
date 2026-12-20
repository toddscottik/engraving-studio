import { Button } from '@mantine/core'
import { ImagePlus } from 'lucide-react'
import example from '../../../references/chainring/template.json'
import type { TemplateTools } from './useTemplateTools'
import type { Draft } from './useTemplateDrag'

export function ReferencePhotoInput({ upload, load }: TemplateTools['photo']) {
  return (
    <input
      hidden
      ref={upload}
      type="file"
      aria-label="Reference photo"
      accept="image/png,image/jpeg,image/webp"
      onChange={(e) => {
        const f = e.target.files?.[0]
        if (f) void load(f)
        e.target.value = ''
      }}
    />
  )
}

function draftPrompt(mode: Draft['mode'], ready: boolean) {
  switch (mode) {
    case 'Polygon':
      return 'Click to add corners. Double-click the last corner or click the first to finish.'
    case 'Diameter':
      return ready
        ? 'Drag the points to adjust, then set the scale.'
        : 'Click four points around the same circle.'
    case 'Distance':
      return ready
        ? 'Drag the points to adjust, then set the scale.'
        : 'Drag between the ends of the known distance.'
    case 'Sector':
      return 'Drag clockwise from the inner edge to the outer edge.'
    case 'Circle':
      return 'Drag from the center to the edge.'
    default:
      return 'Drag from one corner to the opposite corner.'
  }
}

export function TemplateToolbar({
  draft,
  surface,
  error,
  open,
  restoreExample,
  back,
  apply,
  cancel,
}: TemplateTools['toolbar']) {
  const { boundary } = surface
  const calibration = draft?.mode === 'Distance' || draft?.mode === 'Diameter'
  const pointMode = calibration || draft?.mode === 'Polygon'
  const required = draft?.mode === 'Diameter' ? 4 : draft?.mode === 'Polygon' ? 3 : 2
  const count = draft?.points.length ?? 0
  return (
    <>
      <h2>Template tools</h2>
      <div className="tools">
        <button disabled={!!draft} onClick={open}>
          <ImagePlus />
          Load photo
        </button>
        {surface.photo && (
          <button disabled={!!draft} onClick={restoreExample}>
            Use example
          </button>
        )}
      </div>
      {!draft && (
        <div className="template-summary">
          <h2>Reference photo</h2>
          <p>{surface.photo?.name ?? 'Aero chainring'}</p>
          <p>
            {surface.photo?.width ?? example.imageSizePx[0]} ×{' '}
            {surface.photo?.height ?? example.imageSizePx[1]} px
          </p>
          <p>
            {boundary === undefined
              ? 'Drag the band to rotate it. Drag the handles to change its radii or sweep.'
              : boundary && boundary.kind !== 'Polygon'
                ? 'Drag on empty space to redraw. Drag a shape to move it or a handle to resize it.'
                : 'Choose a shape in the inspector. Drag a shape to move it or a vertex to adjust its outline.'}
          </p>
        </div>
      )}
      {draft && (
        <div className="draft-controls">
          <h2>
            {calibration
              ? 'Photo calibration'
              : draft.exclusion !== undefined
                ? 'Mark exclusion'
                : 'Draw ' + (draft.mode === 'Sector' ? 'ring sector' : draft.mode.toLowerCase())}
          </h2>
          <p>
            {draftPrompt(draft.mode, count === required)}{' '}
            {pointMode && (calibration ? count + ' / ' + required : count + ' corners')}
          </p>
          <div className="draft-actions">
            {pointMode && (
              <>
                <Button size="xs" variant="default" disabled={!count} onClick={back}>
                  Back
                </Button>
                <Button size="xs" disabled={count < required} onClick={apply}>
                  {calibration ? 'Set scale' : 'Apply'}
                </Button>
              </>
            )}
            <Button size="xs" variant="subtle" color="gray" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
