import { Checkbox, NativeSelect, NumberInput } from '@mantine/core'
import { fontNames, type Layer } from '../../geometry/geometry'
import type { AuthoringMeta, LayerRole } from '../../merchant/authoring'
import { layerConfig } from '../../merchant/authoring'
import type { LayerPermissions } from '../../merchant/draft'
import type { MerchantAuthoring } from '../../merchant/useMerchantAuthoring'
import { layerTitle } from '../artwork/layers'

const permissionLabels: [keyof LayerPermissions, string][] = [
  ['move', 'Move'],
  ['rotate', 'Rotate'],
  ['resize', 'Resize'],
  ['bend', 'Bend'],
]

function layerKind(layer: Layer) {
  if (layer.type === 'text') return 'Caption'
  if (layer.type === 'svg') return 'SVG artwork'
  return 'Drawing'
}

export function MerchantLayers({
  merchant,
  meta,
  layers,
}: {
  merchant: MerchantAuthoring
  meta: AuthoringMeta
  layers: Layer[]
}) {
  return (
    <section className="merchant-section">
      <h2>Layers</h2>
      <p>
        Starting layers stay available for customer personalization. Fixed artwork is engraved as supplied.
        Permissions start switched off, so a new caption is wording-only until you allow a transformation.
      </p>
      {layers.length === 0 ? (
        <p>Add artwork in Artwork or Template first.</p>
      ) : (
        layers.map((layer) => {
          const config = layerConfig(meta, layer)
          return (
            <div className="merchant-layer" data-config-layer={layer.id} key={layer.id}>
              <div className="merchant-layer-head">
                <strong>{layerTitle(layer)}</strong>
                <span>{layerKind(layer)}</span>
              </div>
              <NativeSelect
                label="Role"
                size="xs"
                value={config.role}
                data={[
                  { value: 'starting', label: 'Starting layer' },
                  { value: 'fixed', label: 'Fixed artwork' },
                ]}
                onChange={(event) => merchant.patchLayerRole(layer, event.currentTarget.value as LayerRole)}
              />
              {config.role === 'starting' ? (
                <>
                  <fieldset className="merchant-permissions">
                    <legend>Customer permissions</legend>
                    {permissionLabels.map(([permission, label]) => (
                      <Checkbox
                        key={permission}
                        size="xs"
                        label={label}
                        checked={config.permissions[permission]}
                        onChange={(event) =>
                          merchant.patchLayerPermission(layer, permission, event.currentTarget.checked)
                        }
                      />
                    ))}
                  </fieldset>
                  {layer.type === 'text' && (
                    <div className="merchant-caption-rules">
                      <Checkbox
                        size="xs"
                        label="Required wording"
                        checked={config.caption.required}
                        onChange={(event) =>
                          merchant.patchCaptionRules(layer, { required: event.currentTarget.checked })
                        }
                      />
                      <NumberInput
                        label="Maximum length"
                        size="xs"
                        min={1}
                        max={128}
                        value={config.caption.maxLength}
                        onChange={(value) => {
                          if (typeof value === 'number')
                            merchant.patchCaptionRules(layer, { maxLength: value })
                        }}
                      />
                      <fieldset className="merchant-fonts">
                        <legend>Allowed caption fonts</legend>
                        {fontNames.map((font) => (
                          <Checkbox
                            key={font}
                            size="xs"
                            label={font}
                            checked={config.caption.fonts.includes(font)}
                            onChange={(event) =>
                              merchant.patchCaptionFont(layer, font, event.currentTarget.checked)
                            }
                          />
                        ))}
                      </fieldset>
                      <p className="curve-help">
                        Leave every font unchecked to allow any bundled font. Selection order is preserved in
                        the preset.
                      </p>
                    </div>
                  )}
                </>
              ) : (
                <p className="curve-help">Engraved as supplied; customers cannot change it.</p>
              )}
            </div>
          )
        })
      )}
    </section>
  )
}
