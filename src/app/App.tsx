import { useMemo, useState } from 'react'
import { Button, Drawer, SegmentedControl } from '@mantine/core'
import { PanelRight, Undo2 } from 'lucide-react'
import { ArtworkInspector } from '../editor/artwork/ArtworkInspector'
import { Canvas } from '../editor/canvas/Canvas'
import { EditorHeader } from './EditorHeader'
import { EditorFooter, EditorStatus } from './EditorStatus'
import { ExportButtons } from '../export/ExportButtons'
import { Field } from '../shared/Field'
import { useFontLibrary } from '../editor/artwork/FontPicker'
import { GuideSettings } from '../editor/canvas/Guides'
import { LayerList } from '../editor/artwork/LayerList'
import { MachineSettings } from '../editor/machine/MachineField'
import { TemplateInspector } from '../editor/template/TemplateInspector'
import { ReferencePhotoInput, TemplateToolbar } from '../editor/template/TemplateTools'
import { useTemplateTools } from '../editor/template/useTemplateTools'
import type { Guide } from '../geometry/alignment'
import { measure, type Fonts, type Transform } from '../geometry/geometry'
import { Signature, usePen } from '../editor/artwork/ink'
import { useLayers } from '../editor/artwork/layers'
import { checkField, type MarkingField } from '../editor/machine/machine'
import { useEditor } from '../store'
import { engravingArea, frame } from '../geometry/surface'
import { useEditorMode } from './useEditorMode'
import { useProjectFiles } from '../project/useProjectFiles'
import { MerchantPanel } from '../editor/merchant/MerchantPanel'
import { useMerchantAuthoring } from '../merchant/useMerchantAuthoring'
import type { MerchantVariant } from '../merchant/variant'
import { ShopperPreview } from '../shopper/ShopperPreview'

export function App({ fonts }: { fonts: Fonts }) {
  const { design, selected, select, commit } = useEditor()
  const { layers, surface } = design
  const { scaled } = frame(surface)
  const mode = useEditorMode(scaled)
  const { templateMode, merchantMode, preview, drawing, editingField, guides, narrow } = mode
  const [transform, setTransform] = useState<Transform | null>(null)
  const [fieldPreview, setFieldPreview] = useState<MarkingField>()
  const [pad, setPad] = useState(false)
  const [strokeWidth, setStrokeWidth] = useState(0.9)
  const [message, setMessage] = useState('')
  const [shopperPreview, setShopperPreview] = useState<MerchantVariant | null>(null)
  const pen = usePen()
  const library = useFontLibrary()
  let resetMerchant = () => {}
  let merchantActive = () => false
  const template = useTemplateTools(
    mode.closeDrawer,
    () => mode.switchInspector(true),
    () => resetMerchant(),
    () => merchantActive(),
  )
  const merchant = useMerchantAuthoring({
    fonts,
    setMessage,
    onOpened(next) {
      template.resetForSurface(next.surface)
      setTransform(null)
      setFieldPreview(undefined)
      mode.switchInspector('merchant')
    },
  })
  resetMerchant = merchant.reset
  merchantActive = () => merchant.active
  const tools = template.canvas

  const area = useMemo(() => engravingArea(tools.surface, tools.sector), [tools.surface, tools.sector])
  const placed = useMemo(
    () => (templateMode ? [] : layers.map((layer) => measure(layer, area, fonts))),
    [layers, area, fonts, templateMode],
  )
  const measured = transform
    ? placed.map((m) => (m.layer.id === selected ? measure({ ...m.layer, ...transform }, area, fonts) : m))
    : placed
  const active = measured.find((m) => m.layer.id === selected)
  const invalid = measured.find((m) => !m.valid)
  const field = fieldPreview ?? design.markingField
  const machine = useMemo(() => checkField(field, measured, scaled), [field, measured, scaled])
  const artwork = useLayers(area, () => {
    mode.editArtwork()
    setMessage('')
  })
  const { patch, removeLayer } = artwork
  const files = useProjectFiles({
    fonts,
    area,
    layers: artwork,
    setMessage,
    merchantActive: () => merchant.active,
    onOpened(next) {
      merchant.reset()
      template.resetForSurface(next.surface)
      setTransform(null)
      setFieldPreview(undefined)
      mode.switchInspector(!next.layers.length)
    },
  })
  const { projectSession } = files
  const pendingReplacement = files.pending || merchant.pending || template.pending

  const [alignment, setAlignment] = useState({ rulers: true, visible: true, snap: true })
  const lines = design.guides ?? []
  function changeGuides(next: Guide[]) {
    if (next.length > lines.length) setAlignment({ ...alignment, visible: true })
    commit({ ...design, guides: next })
  }
  function changeField(markingField?: MarkingField) {
    commit({ ...design, markingField })
    if (!markingField) mode.closeField()
  }
  function finishDrawing() {
    if (pen.lines.length) artwork.addDrawing(pen.lines, strokeWidth, 'Freehand drawing')
    pen.clear()
    mode.endDrawing()
  }
  function openShopperPreview() {
    const draft = merchant.draft
    if (!draft || merchant.draftError || pendingReplacement) return
    const selected = merchant.meta?.finishId ?? ''
    const finishId = draft.finishes.some(
      (finish) => finish.id === selected && finish.id.length > 0 && finish.id.length <= 128,
    )
      ? selected
      : ''
    setShopperPreview({
      kind: 'merchant-variant',
      version: 1,
      units: 'mm',
      preset: draft,
      finishId,
      review: { status: 'unreviewed' },
    })
  }
  const exportBlocked = templateMode
    ? 'Switch to Artwork to export.'
    : drawing
      ? 'Finish drawing to export.'
      : transform
        ? 'Finish the current edit to export.'
        : area.isEmpty()
          ? 'No usable engraving area remains.'
          : ''

  const inspector = (
    <>
      <SegmentedControl
        fullWidth
        data={['Artwork', 'Template', 'Merchant']}
        value={templateMode ? 'Template' : merchantMode ? 'Merchant' : 'Artwork'}
        disabled={drawing}
        onChange={(tab) => {
          template.cancel()
          mode.switchInspector(tab === 'Template' ? 'template' : tab === 'Merchant' ? 'merchant' : 'artwork')
        }}
      />
      {templateMode ? (
        <TemplateInspector tools={template.inspector} />
      ) : editingField ? (
        <MachineSettings
          field={field}
          result={machine}
          change={changeField}
          {...{ measured, selected, select, surface }}
        />
      ) : drawing ? (
        <>
          <h2>Freehand drawing</h2>
          <Field label="Stroke width" value={strokeWidth} min={0.1} max={8} change={setStrokeWidth} />
          <p>Draw directly on the item. Finish to group your strokes as one layer.</p>
        </>
      ) : merchantMode ? (
        <MerchantPanel
          merchant={merchant}
          layers={layers}
          onPreview={openShopperPreview}
          previewPending={pendingReplacement}
        />
      ) : active ? (
        <ArtworkInspector key={projectSession + ':' + active.layer.id} {...{ active, library, patch }} />
      ) : (
        <p>Add text, draw on the face, or upload an SVG to begin.</p>
      )}
    </>
  )
  const status = {
    scaled,
    templateMode,
    drawing,
    editingField,
    field,
    machine,
    toggleField: mode.toggleField,
  }
  const fitStatus = (
    <EditorStatus
      {...status}
      missingBoundary={surface.boundary === null}
      emptyArea={area.isEmpty()}
      active={active}
      invalid={invalid}
    />
  )
  return (
    <>
      <div
        className="app-shell"
        inert={shopperPreview ? true : undefined}
        aria-hidden={shopperPreview ? true : undefined}
      >
        <EditorHeader
          {...{ drawing, templateMode, preview }}
          marking={!!tools.draft}
          editing={!!transform || !!fieldPreview}
          togglePreview={mode.togglePreview}
          newPhoto={template.photo.open}
          openProject={files.openProject}
          openMerchant={() => {
            template.cancel()
            mode.switchInspector('merchant')
          }}
          openMerchantFile={() => {
            template.cancel()
            mode.switchInspector('merchant')
            merchant.openFile()
          }}
          save={files.save}
        >
          <ExportButtons
            measured={measured}
            surface={surface}
            blocked={exportBlocked}
            notify={setMessage}
            perLayer={field?.mode === 'perLayer'}
          />
        </EditorHeader>
        <ReferencePhotoInput {...template.photo} />
        <input hidden type="file" aria-label="Project file" {...files.projectInput} />
        <input hidden type="file" aria-label="Merchant file" {...merchant.fileInput} />
        <input hidden type="file" aria-label="SVG artwork" {...files.svgInput} />
        {message && (
          <div className="notice" role="alert">
            {message}
            <Button variant="subtle" color="dark" onClick={() => setMessage('')}>
              Dismiss
            </Button>
          </div>
        )}
        <main>
          <aside className="library">
            {templateMode ? (
              <TemplateToolbar {...template.toolbar} />
            ) : drawing ? (
              <div className="tools">
                <button disabled={!pen.lines.length} onClick={pen.undo}>
                  <Undo2 />
                  Undo stroke
                </button>
                <Button onClick={finishDrawing}>{pen.lines.length ? 'Done drawing' : 'Exit drawing'}</Button>
              </div>
            ) : (
              <LayerList
                {...{ measured, selected, removeLayer }}
                oversized={machine.oversized}
                select={(id) => {
                  select(id)
                  mode.editArtwork()
                }}
                addText={() => {
                  artwork.addText()
                  if (narrow) mode.openDrawer()
                }}
                startDrawing={mode.startDrawing}
                openSignature={() => setPad(true)}
                uploadSvg={files.uploadSvg}
              />
            )}
          </aside>
          <div className="workspace">
            <div className="topline">
              <div>
                <h1>{surface.photo?.name ?? 'Aero chainring'}</h1>
                <p>
                  {surface.photo
                    ? scaled
                      ? 'Calibrated photo'
                      : 'Draft · Scale required'
                    : 'PASS QUEST · 56T · Front face'}
                </p>
              </div>
              {scaled && !preview && !drawing && !tools.draft && (
                <GuideSettings
                  options={alignment}
                  setOptions={setAlignment}
                  lines={lines}
                  change={changeGuides}
                />
              )}
              {narrow && (
                <Button variant="default" size="xs" leftSection={<PanelRight />} onClick={mode.openDrawer}>
                  {editingField ? 'Marking field' : 'Inspector'}
                </Button>
              )}
            </div>
            <Canvas
              key={JSON.stringify([projectSession, surface.photo?.name, surface.reference])}
              {...{
                surface,
                tools,
                measured,
                selected,
                templateMode,
                preview,
                drawing,
                guides,
                pen,
                strokeWidth,
                select,
              }}
              alignment={alignment}
              lines={lines}
              changeGuides={changeGuides}
              field={field}
              setups={machine.setups}
              editingField={editingField}
              onField={(next, done) => {
                setFieldPreview(done ? undefined : next)
                if (done && next) changeField(next)
              }}
              area={area.pathData}
              onTransform={(p, done) => {
                if (done && p) patch(p)
                setTransform(done ? null : p)
              }}
            />
            <EditorFooter
              {...status}
              preview={preview}
              guides={guides}
              setGuides={mode.setGuides}
              narrow={narrow}
            />
          </div>
          {narrow ? (
            <Drawer
              opened={mode.drawer && !shopperPreview}
              onClose={mode.closeDrawer}
              position="right"
              size="min(340px, 92vw)"
              title="Inspector"
            >
              <div className="inspector">
                {fitStatus}
                {inspector}
              </div>
            </Drawer>
          ) : (
            <aside className="inspector">
              <div className="properties">{inspector}</div>
              {fitStatus}
            </aside>
          )}
        </main>
        {pad && (
          <Signature
            close={() => setPad(false)}
            place={(lines, width) => {
              artwork.addDrawing(lines, width, 'Signature')
              setPad(false)
            }}
          />
        )}
      </div>
      {shopperPreview && (
        <ShopperPreview variant={shopperPreview} fonts={fonts} onExit={() => setShopperPreview(null)} />
      )}
    </>
  )
}
