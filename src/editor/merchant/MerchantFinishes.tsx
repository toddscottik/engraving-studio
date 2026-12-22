import { Button, NativeSelect, TextInput } from '@mantine/core'
import type { AuthoringMeta, FinishRow } from '../../merchant/authoring'
import type { MerchantAuthoring } from '../../merchant/useMerchantAuthoring'

export function MerchantFinishes({ merchant, meta }: { merchant: MerchantAuthoring; meta: AuthoringMeta }) {
  const options = meta.finishes
    .filter((finish) => finish.id.trim())
    .map((finish, index) => ({
      value: finish.id.trim(),
      label: finish.name.trim() || finish.id.trim() || `Finish ${index + 1}`,
    }))
  if (meta.finishId && !options.some((option) => option.value === meta.finishId))
    options.push({ value: meta.finishId, label: `${meta.finishId} (not offered)` })
  return (
    <section className="merchant-section">
      <h2>Finishes</h2>
      <p>
        Offer the finishes this product can be made in. The draft finish selection is used when you copy the
        draft to a new variant; an existing variant copy keeps its own independent finish choices.
      </p>
      {meta.finishes.map((finish, index) => (
        <div className="merchant-finish" data-finish-row key={index}>
          <TextInput
            label="Finish name"
            size="xs"
            maxLength={128}
            value={finish.name}
            onChange={(event) =>
              merchant.patchFinish(index, { name: event.currentTarget.value } satisfies Partial<FinishRow>)
            }
          />
          <TextInput
            label="Finish ID"
            size="xs"
            maxLength={128}
            value={finish.id}
            onChange={(event) => merchant.patchFinish(index, { id: event.currentTarget.value })}
          />
          <TextInput
            label="Finish color"
            size="xs"
            maxLength={7}
            placeholder="#A9B4C0"
            value={finish.color}
            onChange={(event) => merchant.patchFinish(index, { color: event.currentTarget.value })}
          />
          <Button size="xs" variant="subtle" color="red" onClick={() => merchant.removeFinish(index)}>
            Remove finish {index + 1}
          </Button>
        </div>
      ))}
      <Button size="xs" variant="default" onClick={merchant.addFinish}>
        Add finish
      </Button>
      <NativeSelect
        mt="sm"
        size="xs"
        label="Draft selected finish"
        value={meta.finishId}
        data={[{ value: '', label: 'No finish selected' }, ...options]}
        onChange={(event) => merchant.changeFinishId(event.currentTarget.value)}
      />
    </section>
  )
}
