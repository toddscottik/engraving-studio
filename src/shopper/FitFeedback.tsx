import type { ShopperSubmission } from './fit.ts'

function blockerMessages(validation: ShopperSubmission, targetId: string, hasFinishes: boolean) {
  const { blockers, measured } = validation
  const measuredByLayer = new Map(measured.map((row) => [row.layer.id, row]))
  const messages: string[] = []
  for (const blocker of blockers) {
    switch (blocker.code) {
      case 'example-only':
        messages.push('Enter a name to replace the example. The example is not orderable.')
        break
      case 'blank':
        messages.push(
          blocker.layerId && blocker.layerId !== targetId
            ? 'Another required caption is blank. Add its wording in the shopper preview before reviewing.'
            : 'Enter a nonblank name.',
        )
        break
      case 'over-limit':
        messages.push('This name is too long for this item. Try a shorter name.')
        break
      case 'stale-name':
        messages.push(
          'Your latest name is not in the preview yet. Adjust the name or choose an allowed font.',
        )
        break
      case 'invalid-target':
        messages.push('This item has no starting caption to personalize.')
        break
      case 'font':
        messages.push(
          blocker.layerId && blocker.layerId !== targetId
            ? 'Another caption uses a font that is not available or offered. Choose an allowed bundled font for it in the shopper preview or update the merchant preset before reviewing.'
            : 'Choose an allowed bundled font for the highlighted caption.',
        )
        break
      case 'finish':
        messages.push(hasFinishes ? 'Choose an available finish.' : 'No finish is offered for this item.')
        break
      case 'uncalibrated':
        messages.push('This item is not calibrated for production.')
        break
      case 'no-area':
        messages.push('No engraving area is marked for this item.')
        break
      case 'empty-area':
        messages.push('The engraving area is empty after exclusions and clearance.')
        break
      case 'out-of-area':
        messages.push(
          blocker.layerId === targetId
            ? 'Part of the name crosses the engraving area.'
            : 'Another caption or layer crosses the engraving area. Fix it in the shopper preview or merchant authoring before reviewing.',
        )
        break
      case 'invalid-artwork': {
        const layerError = blocker.layerId ? (measuredByLayer.get(blocker.layerId)?.error ?? '') : ''
        const secondary = !!blocker.layerId && blocker.layerId !== targetId
        if (!blocker.layerId)
          messages.push('The design has no artwork to export. Add or restore artwork before reviewing.')
        else if (secondary && /enter a caption/i.test(layerError))
          messages.push(
            'Another caption is blank, so the design cannot be exported. Add wording to that caption in the shopper preview or remove the layer in merchant authoring before reviewing.',
          )
        else if (secondary)
          messages.push(
            'Another caption or layer cannot be engraved, so the design cannot be exported. Fix or remove that layer in the shopper preview or merchant authoring before reviewing.',
          )
        else if (/enter a caption/i.test(layerError))
          messages.push('The name caption is blank and cannot be exported. Enter a nonblank name.')
        else messages.push('The name caption cannot be engraved. Check the wording and fit details.')
        break
      }
    }
  }
  return Array.from(new Set(messages))
}

export function FitFeedback({
  validation,
  targetId,
  hasFinishes,
}: {
  validation: ShopperSubmission
  targetId: string
  hasFinishes: boolean
}) {
  const { valid, blockers, affectedLetters } = validation
  const messages = blockerMessages(validation, targetId, hasFinishes)
  const targetOver = blockers.some(
    (blocker) => blocker.code === 'out-of-area' && blocker.layerId === targetId,
  )
  const affected = affectedLetters.map((letter) => `${letter.char} (position ${letter.index + 1})`)
  const targetAffected = affectedLetters.some((letter) => letter.layerId === targetId)
  const adviseShorterName = targetOver || targetAffected

  return (
    <section
      id="guided-fit-feedback"
      className="guided-feedback"
      aria-labelledby="guided-fit-heading"
      data-shopper-fit-feedback
      data-shopper-fit-valid={valid ? 'true' : 'false'}
    >
      <h2 id="guided-fit-heading">Fit check</h2>
      {valid ? (
        <p className="guided-feedback-ready" role="status">
          This design fits the engraving area. Ready for the next step.
        </p>
      ) : (
        <div className="guided-feedback-invalid" role="alert">
          <ul>
            {messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}
      {affected.length > 0 && (
        <p className="guided-affected" data-shopper-affected-letters>
          <strong>Affected letters:</strong> {affected.join(', ')}. These letters cross the engraving boundary
          and are highlighted on the preview.{adviseShorterName ? ' Try a shorter name.' : ''}
        </p>
      )}
      {!valid && affected.length === 0 && targetOver && <p className="guided-advice">Try a shorter name.</p>}
    </section>
  )
}
