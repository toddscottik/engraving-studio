import { Button, TextInput } from '@mantine/core'
import { Eye } from 'lucide-react'
import type { Layer } from '../../geometry/geometry'
import type { MerchantAuthoring } from '../../merchant/useMerchantAuthoring'
import { MerchantFinishes } from './MerchantFinishes'
import { MerchantLayers } from './MerchantLayers'
import { MerchantProvenance } from './MerchantProvenance'
import { MerchantVariantPanel } from './MerchantVariantPanel'

export function MerchantPanel({
  merchant,
  layers,
  onPreview,
  previewPending,
}: {
  merchant: MerchantAuthoring
  layers: Layer[]
  onPreview: () => void
  previewPending: boolean
}) {
  const { meta } = merchant
  if (!meta) {
    return (
      <div className="merchant-panel">
        <h2>Merchant preset</h2>
        <p>
          Prepare a reusable local preset from an existing design. Calibrate the photo and mark the allowed
          area in Template, then place the example artwork in Artwork before choosing what a customer may
          change.
        </p>
        <p>
          A preset records the design, wording rules, finishes and dimension provenance. Everything can be
          saved offline without an account, machine profile or publishing service.
        </p>
        <div className="merchant-actions">
          <Button size="sm" onClick={merchant.start}>
            Start from this design
          </Button>
          <Button size="sm" variant="default" onClick={merchant.openFile}>
            Open merchant file
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="merchant-panel">
      <div className="merchant-top-actions">
        <Button size="xs" disabled={!!merchant.draftError} onClick={merchant.saveDraft}>
          Save merchant draft
        </Button>
        <Button size="xs" variant="default" disabled={!merchant.variant} onClick={merchant.saveVariant}>
          Save merchant variant
        </Button>
        <Button
          size="xs"
          variant="default"
          leftSection={<Eye />}
          disabled={!merchant.draft || !!merchant.draftError || previewPending}
          onClick={onPreview}
        >
          Preview as shopper
        </Button>
        <Button size="xs" variant="subtle" onClick={merchant.openFile}>
          Open merchant file
        </Button>
      </div>
      {merchant.draftError && (
        <p className="warning merchant-error" role="alert">
          {merchant.draftError}
        </p>
      )}
      <section className="merchant-section">
        <h2>Preset identity</h2>
        <p>Identify the product variant and the single item face this preset describes.</p>
        <div className="fields">
          <TextInput
            label="Variant ID"
            size="xs"
            maxLength={128}
            value={meta.variant.id}
            onChange={(event) => merchant.patchIdentity('variant', { id: event.currentTarget.value })}
          />
          <TextInput
            label="Variant name"
            size="xs"
            maxLength={256}
            value={meta.variant.name}
            onChange={(event) => merchant.patchIdentity('variant', { name: event.currentTarget.value })}
          />
          <TextInput
            label="Face ID"
            size="xs"
            maxLength={128}
            value={meta.face.id}
            onChange={(event) => merchant.patchIdentity('face', { id: event.currentTarget.value })}
          />
          <TextInput
            label="Face name"
            size="xs"
            maxLength={256}
            value={meta.face.name}
            onChange={(event) => merchant.patchIdentity('face', { name: event.currentTarget.value })}
          />
        </div>
      </section>
      <MerchantLayers merchant={merchant} meta={meta} layers={layers} />
      <MerchantFinishes merchant={merchant} meta={meta} />
      <MerchantProvenance merchant={merchant} meta={meta} />
      <MerchantVariantPanel merchant={merchant} />
    </div>
  )
}
