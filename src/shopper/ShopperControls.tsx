import { useEffect, useState } from 'react'
import { NativeSelect, SegmentedControl, TextInput } from '@mantine/core'
import { fontNames, type FontName, type Layer } from '../geometry/geometry'
import { draftLayers, type MerchantDraft, type StartingLayer } from '../merchant/draft'
import { Field } from '../shared/Field'
import type { ShopperEdit, ShopperEditOptions } from './session.ts'
import type { ShopperFontStatus } from './useShopperSession'

type Props = {
  preset: MerchantDraft
  finishId: string
  selectedId: string
  fontStatus: ShopperFontStatus
  onSelect: (id: string) => void
  onEdit: (edit: ShopperEdit, options?: ShopperEditOptions) => boolean
  onChangeFont: (layerId: string, font: FontName) => void | Promise<boolean>
}

function layerName(layer: Layer) {
  return layer.type === 'text' ? layer.text || 'Empty caption' : layer.name
}

function layerKind(layer: Layer) {
  if (layer.type === 'text') return 'Caption'
  if (layer.type === 'svg') return 'Artwork'
  return 'Drawing'
}

function layerPermissions(entry: StartingLayer) {
  return entry.permissions ?? { move: false, rotate: false, resize: false, bend: false }
}

function fontBlockedFor(entry: StartingLayer, layer: Extract<Layer, { type: 'text' }>) {
  if (typeof layer.font !== 'string' || !fontNames.includes(layer.font)) return true
  const offered = entry.caption?.fonts ?? []
  return offered.length > 0 && !offered.includes(layer.font)
}

export function ShopperControls({
  preset,
  finishId,
  selectedId,
  fontStatus,
  onSelect,
  onEdit,
  onChangeFont,
}: Props) {
  const layers = draftLayers(preset)
  const starting = new Map(preset.startingLayers.map((entry) => [entry.layer.id, entry]))
  const selectedEntry = starting.get(selectedId)
  const selectedLayer = selectedEntry?.layer
  const [wordingDraft, setWordingDraft] = useState<{ layer: Layer; text: string } | null>(null)
  useEffect(() => {
    setWordingDraft(null)
  }, [selectedLayer])
  const textLayer = selectedLayer?.type === 'text' ? selectedLayer : undefined
  const fontBlocked = !!textLayer && !!selectedEntry && fontBlockedFor(selectedEntry, textLayer)
  const wording = textLayer && wordingDraft?.layer === textLayer ? wordingDraft.text : (textLayer?.text ?? '')
  const required = selectedEntry?.caption?.required === true
  const requiredBlank = !!textLayer && required && wording.trim().length === 0
  const permissions = selectedEntry ? layerPermissions(selectedEntry) : undefined
  const finishes = preset.finishes.filter((option) => option.id.length > 0 && option.id.length <= 128)
  const selectedFinish = finishes.find((option) => option.id === finishId)
  const finishData = [
    ...(selectedFinish
      ? []
      : [{ value: '', label: finishes.length ? 'Choose a finish' : 'No finish offered', disabled: true }]),
    ...finishes.map((option) => ({ value: option.id, label: option.name.trim() || option.id })),
  ]
  const finishColor =
    selectedFinish?.color && /^#[0-9a-f]{6}$/i.test(selectedFinish.color) ? selectedFinish.color : undefined

  return (
    <aside className="shopper-sidebar" aria-label="Shopper controls">
      {finishes.length > 0 && (
        <section className="shopper-section">
          <h2>Material finish</h2>
          <div className="shopper-finish-row">
            <NativeSelect
              label="Finish"
              size="sm"
              value={selectedFinish ? selectedFinish.id : ''}
              data={finishData}
              onChange={(event) => {
                const value = event.currentTarget.value
                if (value) onEdit({ type: 'finish', finishId: value })
              }}
            />
            {finishColor && (
              <span
                className="shopper-swatch"
                style={{ backgroundColor: finishColor }}
                aria-label={
                  (selectedFinish?.name.trim() || selectedFinish?.id || 'Selected finish') + ' color'
                }
              />
            )}
          </div>
        </section>
      )}

      <section className="shopper-section">
        <h2>Layers</h2>
        <p className="shopper-help">Choose a starting layer to personalize it.</p>
        {layers.length ? (
          <div className="shopper-layer-list">
            {layers.map((layer) => {
              const entry = starting.get(layer.id)
              if (!entry)
                return (
                  <div key={layer.id} className="shopper-layer-fixed" data-shopper-fixed={layer.id}>
                    <span>{layerName(layer)}</span>
                    <small>Fixed</small>
                  </div>
                )
              return (
                <button
                  key={layer.id}
                  type="button"
                  className="shopper-layer-button"
                  data-shopper-select={layer.id}
                  aria-label={layerName(layer)}
                  aria-pressed={selectedId === layer.id}
                  onClick={() => onSelect(layer.id)}
                >
                  <span>{layerName(layer)}</span>
                  <small>{layerKind(layer)}</small>
                </button>
              )
            })}
          </div>
        ) : (
          <p className="shopper-help">This preset has no artwork yet.</p>
        )}
      </section>

      {selectedEntry && selectedLayer ? (
        <section className="shopper-section shopper-personalize">
          <div className="shopper-selected-head">
            <h2>{layerName(selectedLayer)}</h2>
            <span>{layerKind(selectedLayer)}</span>
          </div>

          {textLayer && (
            <div className="shopper-caption-controls">
              <TextInput
                label="Wording"
                size="sm"
                value={wording}
                disabled={fontBlocked}
                error={requiredBlank ? 'Wording is required for this caption.' : undefined}
                aria-describedby="shopper-wording-help"
                onChange={(event) => {
                  const text = event.currentTarget.value
                  const applied = onEdit(
                    { type: 'wording', layerId: textLayer.id, text },
                    { merge: `wording:${textLayer.id}` },
                  )
                  if (applied) {
                    setWordingDraft(null)
                  } else if (required && text.trim().length === 0) {
                    setWordingDraft({ layer: textLayer, text })
                  } else {
                    setWordingDraft(null)
                    event.currentTarget.value = textLayer.text
                  }
                }}
              />
              <p id="shopper-wording-help" className="shopper-help">
                {fontBlocked
                  ? 'Choose an allowed bundled font before changing the wording.'
                  : `${Array.from(wording.normalize()).length} of ${
                      selectedEntry.caption?.maxLength ?? 128
                    } characters.`}
              </p>
              <FontControl
                entry={selectedEntry}
                layer={textLayer}
                fontStatus={fontStatus}
                onChange={(font) => void onChangeFont(textLayer.id, font)}
              />
            </div>
          )}

          {permissions &&
          (permissions.move ||
            permissions.rotate ||
            permissions.resize ||
            (permissions.bend && selectedLayer.type === 'text')) ? (
            <div className="shopper-geometry">
              {permissions.move && (
                <div className="fields">
                  <Field
                    label="X position"
                    value={selectedLayer.x}
                    change={(x) =>
                      onEdit(
                        { type: 'move', layerId: selectedLayer.id, x, y: selectedLayer.y },
                        { merge: `move-x:${selectedLayer.id}` },
                      )
                    }
                  />
                  <Field
                    label="Y position"
                    value={selectedLayer.y}
                    change={(y) =>
                      onEdit(
                        { type: 'move', layerId: selectedLayer.id, x: selectedLayer.x, y },
                        { merge: `move-y:${selectedLayer.id}` },
                      )
                    }
                  />
                </div>
              )}
              {permissions.rotate && (
                <Field
                  label="Rotation"
                  suffix="°"
                  min={-360}
                  max={360}
                  value={selectedLayer.rotation}
                  change={(rotation) =>
                    onEdit(
                      { type: 'rotate', layerId: selectedLayer.id, rotation },
                      { merge: `rotate:${selectedLayer.id}` },
                    )
                  }
                />
              )}
              {permissions.resize &&
                (selectedLayer.type === 'text' ? (
                  <Field
                    label="Text size"
                    min={1}
                    max={60}
                    value={selectedLayer.size}
                    change={(size) =>
                      onEdit(
                        { type: 'resize', layerId: selectedLayer.id, size },
                        { merge: `text-size:${selectedLayer.id}` },
                      )
                    }
                  />
                ) : (
                  <Field
                    label="Scale"
                    suffix="%"
                    min={1}
                    max={10000}
                    value={selectedLayer.scale * 100}
                    change={(scale) =>
                      onEdit(
                        { type: 'resize', layerId: selectedLayer.id, scale: scale / 100 },
                        { merge: `scale:${selectedLayer.id}` },
                      )
                    }
                  />
                ))}
              {permissions.bend && selectedLayer.type === 'text' && (
                <div className="shopper-bend">
                  <span className="shopper-field-label">Text path</span>
                  <SegmentedControl
                    fullWidth
                    size="xs"
                    aria-label="Text path"
                    value={selectedLayer.curved ? selectedLayer.direction : 'straight'}
                    data={[
                      { value: 'straight', label: 'Straight' },
                      { value: 'up', label: 'Arch up' },
                      { value: 'down', label: 'Arch down' },
                    ]}
                    onChange={(value) =>
                      onEdit({
                        type: 'bend',
                        layerId: selectedLayer.id,
                        curved: value !== 'straight',
                        direction: value === 'down' ? 'down' : 'up',
                        radius: selectedLayer.radius,
                      })
                    }
                  />
                  {selectedLayer.curved && (
                    <Field
                      label="Curve radius"
                      min={5}
                      max={1000}
                      value={selectedLayer.radius}
                      change={(radius) =>
                        onEdit(
                          {
                            type: 'bend',
                            layerId: selectedLayer.id,
                            curved: true,
                            direction: selectedLayer.direction,
                            radius,
                          },
                          { merge: `bend-radius:${selectedLayer.id}` },
                        )
                      }
                    />
                  )}
                </div>
              )}
            </div>
          ) : selectedLayer.type === 'text' ? (
            <p className="shopper-help">This merchant only allows wording and font changes for this layer.</p>
          ) : (
            <p className="shopper-help">This layer is locked by the merchant.</p>
          )}
        </section>
      ) : (
        <p className="shopper-help">Select a starting layer to begin.</p>
      )}
    </aside>
  )
}

function FontControl({
  entry,
  layer,
  fontStatus,
  onChange,
}: {
  entry: StartingLayer
  layer: Extract<Layer, { type: 'text' }>
  fontStatus: ShopperFontStatus
  onChange: (font: FontName) => void
}) {
  const offered = entry.caption?.fonts ?? []
  const allowed: readonly FontName[] = offered.length ? offered : fontNames
  const current = typeof layer.font === 'string' ? layer.font : ''
  const custom = typeof layer.font === 'string' ? undefined : layer.font
  const currentOffered = !!current && allowed.includes(current as FontName)
  const placeholder = custom
    ? `${custom.name} — choose a bundled font`
    : current
      ? `${current} — choose an allowed font`
      : 'Choose a bundled font'
  const data = [
    ...(currentOffered ? [] : [{ value: '', label: placeholder, disabled: true }]),
    ...allowed.map((font) => ({ value: font, label: font })),
  ]
  return (
    <NativeSelect
      label="Font"
      size="sm"
      value={currentOffered ? current : ''}
      data={data}
      disabled={fontStatus.loading}
      aria-describedby={currentOffered ? undefined : 'shopper-wording-help'}
      onChange={(event) => {
        const value = event.currentTarget.value
        if (value) onChange(value as FontName)
      }}
    />
  )
}
