import { Button, NativeSelect, TextInput } from '@mantine/core'
import type { AuthoringMeta } from '../../merchant/authoring'
import type { ProvenanceBasis } from '../../merchant/draft'
import type { MerchantAuthoring } from '../../merchant/useMerchantAuthoring'

const basisOptions = [
  { value: 'published-specification', label: 'Published specification' },
  { value: 'photo-estimate', label: 'Photo estimate' },
  { value: 'user-chosen', label: 'User chosen' },
]

export function MerchantProvenance({ merchant, meta }: { merchant: MerchantAuthoring; meta: AuthoringMeta }) {
  return (
    <section className="merchant-section">
      <h2>Dimension provenance</h2>
      <p>
        Record how each physical dimension was obtained. Published specifications, photo estimates and
        merchant-chosen boundaries mean different things; a source or note can explain each one.
      </p>
      {meta.provenance.map((row, index) => (
        <div className="merchant-provenance" data-provenance-row key={index}>
          <TextInput
            label="Dimension"
            size="xs"
            maxLength={160}
            placeholder="boltCircleDiameter"
            value={row.key}
            onChange={(event) => merchant.patchProvenance(index, { key: event.currentTarget.value })}
          />
          <NativeSelect
            label="Basis"
            size="xs"
            value={row.basis}
            data={basisOptions}
            onChange={(event) =>
              merchant.patchProvenance(index, {
                basis: event.currentTarget.value as ProvenanceBasis,
              })
            }
          />
          <TextInput
            label="Source"
            size="xs"
            maxLength={500}
            value={row.source}
            onChange={(event) => merchant.patchProvenance(index, { source: event.currentTarget.value })}
          />
          <TextInput
            label="Note"
            size="xs"
            maxLength={1000}
            value={row.note}
            onChange={(event) => merchant.patchProvenance(index, { note: event.currentTarget.value })}
          />
          <Button size="xs" variant="subtle" color="red" onClick={() => merchant.removeProvenance(index)}>
            Remove provenance {index + 1}
          </Button>
        </div>
      ))}
      <Button size="xs" variant="default" onClick={merchant.addProvenance}>
        Add provenance
      </Button>
    </section>
  )
}
