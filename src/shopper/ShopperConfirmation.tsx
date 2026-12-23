import { useEffect, useRef } from 'react'
import { Button, Checkbox } from '@mantine/core'
import type { Caption } from '../geometry/geometry.ts'
import type { ShopperSubmissionResult, ShopperSubmissionStatus } from './useShopperSubmission.ts'

export type ShopperConfirmationProps = {
  name: string
  targetLayer: Caption
  finishLabel: string
  finishColor?: string
  fontLabel: string
  confirmed: boolean
  onConfirmedChange: (value: boolean) => void
  canConfirm: boolean
  canSubmit: boolean
  submitting: boolean
  status: ShopperSubmissionStatus
  error: string | null
  result: ShopperSubmissionResult
  onBack: () => void
  onSubmit: () => void | Promise<unknown>
}

function formatNumber(value: number) {
  const rounded = Math.round(value * 100) / 100
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

function placementText(layer: Caption) {
  const curve = layer.curved
    ? `${layer.direction === 'up' ? 'Arch up' : 'Arch down'} (radius ${formatNumber(layer.radius)} mm)`
    : 'Straight'
  return [
    `X ${formatNumber(layer.x)} mm`,
    `Y ${formatNumber(layer.y)} mm`,
    `Rotation ${formatNumber(layer.rotation)}°`,
    `Text size ${formatNumber(layer.size)} mm`,
    curve,
    `Letter spacing ${formatNumber(layer.spacing)} mm`,
  ].join(' · ')
}

export function ShopperConfirmation({
  name,
  targetLayer,
  finishLabel,
  finishColor,
  fontLabel,
  confirmed,
  onConfirmedChange,
  canConfirm,
  canSubmit,
  submitting,
  status,
  error,
  result,
  onBack,
  onSubmit,
}: ShopperConfirmationProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    headingRef.current?.focus()
  }, [])
  const locked = submitting || status === 'preview' || status === 'success' || !!result
  const headingHelp =
    status === 'success'
      ? 'Submission complete.'
      : status === 'preview'
        ? 'Preview only; no order was placed.'
        : status === 'submitting'
          ? 'Submitting the design. Your entries stay visible if submission fails.'
          : status === 'error'
            ? 'Submission did not complete. Your entries are unchanged and ready to edit or retry.'
            : 'Check the exact spelling, placement and finish before submitting. Nothing has been sent yet.'

  return (
    <section className="guided-review" aria-labelledby="guided-review-heading" data-shopper-review>
      <div className="guided-review-head">
        <h2 id="guided-review-heading" ref={headingRef} tabIndex={-1}>
          Review design
        </h2>
        <p className="guided-help">{headingHelp}</p>
      </div>

      <dl className="guided-review-facts">
        <div>
          <dt>Exact spelling</dt>
          <dd className="guided-review-name" data-shopper-review-name>
            {name}
          </dd>
        </div>
        <div>
          <dt>Placement</dt>
          <dd data-shopper-review-placement>{placementText(targetLayer)}</dd>
        </div>
        <div>
          <dt>Finish</dt>
          <dd className="guided-review-finish" data-shopper-review-finish>
            {finishColor && (
              <span
                className="shopper-swatch"
                style={{ backgroundColor: finishColor }}
                aria-label={finishLabel + ' color'}
              />
            )}
            <span>{finishLabel}</span>
          </dd>
        </div>
        <div>
          <dt>Font</dt>
          <dd data-shopper-review-font>{fontLabel}</dd>
        </div>
      </dl>

      <Checkbox
        size="sm"
        className="guided-review-confirm"
        label="I confirm the exact spelling, placement and finish are correct."
        checked={confirmed}
        disabled={!canConfirm || locked}
        onChange={(event) => onConfirmedChange(event.currentTarget.checked)}
      />

      {status === 'submitting' && (
        <p className="guided-submit-status" role="status" data-shopper-submit-status>
          Submitting design…
        </p>
      )}
      {status === 'error' && error && (
        <p className="guided-submit-error" role="alert" data-shopper-submit-error>
          {error}
        </p>
      )}
      {status === 'preview' && (
        <p className="guided-submit-result" role="status" data-shopper-submit-result="preview">
          Preview only: no order was placed and nothing was sent.
        </p>
      )}
      {status === 'success' && (
        <p className="guided-submit-result" role="status" data-shopper-submit-result="success">
          Design submitted.
        </p>
      )}

      <div className="guided-review-actions">
        <Button size="sm" variant="default" disabled={submitting} onClick={onBack}>
          Back to edit
        </Button>
        <Button size="sm" disabled={!canSubmit} onClick={() => void onSubmit()}>
          Submit design
        </Button>
      </div>
    </section>
  )
}
