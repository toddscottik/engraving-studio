import { Button, NativeSelect, TextInput } from '@mantine/core'
import type { MerchantAuthoring } from '../../merchant/useMerchantAuthoring'

function reviewTime(at: string) {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? at : date.toLocaleString()
}

export function MerchantVariantPanel({ merchant }: { merchant: MerchantAuthoring }) {
  const { variant, eligibility } = merchant
  if (!variant) {
    return (
      <section className="merchant-section">
        <h2>Variant copy and review</h2>
        <p>
          Copy the current draft and selected finish into an independent variant before reviewing it. Later
          draft edits do not change an existing copy.
        </p>
        <Button size="xs" disabled={!!merchant.draftError} onClick={merchant.copyToVariant}>
          Copy to variant
        </Button>
      </section>
    )
  }
  const stale = eligibility?.blockers.some((issue) => issue.code === 'review-stale') ?? false
  const status = variant.review.status === 'reviewed' ? (stale ? 'stale' : 'reviewed') : 'unreviewed'
  const copyFinishOptions = variant.preset.finishes
    .filter((finish) => finish.id.trim())
    .map((finish, index) => ({
      value: finish.id.trim(),
      label: finish.name.trim() || finish.id.trim() || `Finish ${index + 1}`,
    }))
  if (variant.finishId && !copyFinishOptions.some((option) => option.value === variant.finishId))
    copyFinishOptions.push({ value: variant.finishId, label: `${variant.finishId} (not offered)` })
  const selectedFinish = variant.finishId
    ? variant.preset.finishes.find((finish) => finish.id.trim() === variant.finishId)
    : undefined
  const finishLabel = !variant.finishId
    ? 'No finish selected'
    : selectedFinish
      ? selectedFinish.name.trim() || selectedFinish.id.trim() || variant.finishId
      : `${variant.finishId} (not offered)`
  const variantLabel =
    variant.preset.variant.name.trim() || variant.preset.variant.id.trim() || 'Unnamed variant'
  return (
    <section className="merchant-section">
      <h2>Variant copy and review</h2>
      <p>
        This variant is an independent snapshot of the preset and selected finish. Copy identity and finish
        edits change only this copy; source draft edits do not change it. Copy the draft again to replace it.
      </p>
      <div className="fields">
        <TextInput
          label="Copy variant ID"
          size="xs"
          maxLength={128}
          value={variant.preset.variant.id}
          onChange={(event) => merchant.changeCopyIdentity({ id: event.currentTarget.value })}
        />
        <TextInput
          label="Copy variant name"
          size="xs"
          maxLength={256}
          value={variant.preset.variant.name}
          onChange={(event) => merchant.changeCopyIdentity({ name: event.currentTarget.value })}
        />
      </div>
      <NativeSelect
        mt="xs"
        size="xs"
        label="Variant copy finish"
        value={variant.finishId}
        data={[{ value: '', label: 'No finish selected' }, ...copyFinishOptions]}
        onChange={(event) => merchant.changeCopyFinish(event.currentTarget.value)}
      />
      <Button size="xs" variant="default" disabled={!!merchant.draftError} onClick={merchant.copyToVariant}>
        Copy draft to a new variant
      </Button>
      <div className="merchant-review">
        <p className="merchant-review-target" data-review-target>
          Review target: {variantLabel} · {finishLabel}
        </p>
        <p className="merchant-review-state" data-review-status={status}>
          {variant.review.status === 'reviewed'
            ? `Reviewed by ${variant.review.by} on ${reviewTime(variant.review.at)}${
                variant.review.note ? ` — ${variant.review.note}` : ''
              }`
            : 'Not reviewed yet.'}
        </p>
        {stale && (
          <p className="warning">This variant changed after review. Review it again before publishing.</p>
        )}
        <TextInput
          label="Reviewer name"
          size="xs"
          maxLength={200}
          value={merchant.reviewer}
          onChange={(event) => merchant.setReviewer(event.currentTarget.value)}
        />
        <TextInput
          label="Review note"
          size="xs"
          maxLength={1000}
          value={merchant.reviewNote}
          onChange={(event) => merchant.setReviewNote(event.currentTarget.value)}
        />
        <Button size="xs" onClick={merchant.markReviewed}>
          Mark reviewed
        </Button>
      </div>
      {eligibility && (
        <section
          className="merchant-eligibility"
          data-eligible={eligibility.eligible ? 'true' : 'false'}
          data-reasons={eligibility.blockers.map((issue) => issue.code).join(' ')}
        >
          <h2>Eligibility</h2>
          <p className="merchant-eligibility-state">
            <strong>{eligibility.eligible ? 'Eligible' : 'Not eligible'}</strong>
          </p>
          {eligibility.blockers.length > 0 && (
            <>
              <h3>Eligibility blockers</h3>
              <ul className="merchant-issues" aria-label="Eligibility blockers">
                {eligibility.blockers.map((issue, index) => (
                  <li key={index} data-reason={issue.code}>
                    {issue.message}
                  </li>
                ))}
              </ul>
            </>
          )}
          {eligibility.advisories.length > 0 && (
            <>
              <h3>Eligibility advisories</h3>
              <ul className="merchant-issues" aria-label="Eligibility advisories">
                {eligibility.advisories.map((issue, index) => (
                  <li key={index} data-reason={issue.code}>
                    {issue.message}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="curve-help">
            Machine fit is advisory only and never blocks eligibility. No machine profile or account is
            required.
          </p>
        </section>
      )}
    </section>
  )
}
