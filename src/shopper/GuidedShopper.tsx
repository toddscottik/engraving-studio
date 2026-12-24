import { useEffect, useRef } from 'react'
import { Button, NativeSelect } from '@mantine/core'
import { Redo2, RotateCcw, Sparkles, Undo2, X } from 'lucide-react'
import { bundledFonts } from '../editor/artwork/bundledFonts.ts'
import type { FontName, Fonts } from '../geometry/geometry.ts'
import type { MerchantVariant } from '../merchant/variant.ts'
import { FitFeedback } from './FitFeedback.tsx'
import type { ShopperRestoreInput } from './restore.ts'
import { ShopperCanvas } from './ShopperCanvas.tsx'
import { ShopperConfirmation } from './ShopperConfirmation.tsx'
import { ShopperName } from './ShopperName.tsx'
import type { ShopperSubmissionSnapshot } from './submission.ts'
import { guidedFinishLabel, useGuidedShopper } from './useGuidedShopper.ts'
import { useShopperSubmission } from './useShopperSubmission.ts'
import '../styles/guided-shopper.css'

export type { ShopperSubmissionSnapshot } from './submission.ts'

export type GuidedShopperProps = {
  variant: MerchantVariant
  fonts?: Fonts
  onExit: () => void
  onSubmit?: (submission: ShopperSubmissionSnapshot) => void | Promise<void>
  // Remount with a restored input after a stale revision; the flow starts in
  // the unconfirmed edit step and revalidates against the new pinned variant.
  restore?: ShopperRestoreInput
  // Storefront embeds supply pinned fonts only; they must never load the
  // active editor font bundle as a fallback.
  allowActiveFontFallback?: boolean
}

const focusableSelector =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusableControls(dialog: HTMLElement) {
  return Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector)).filter((element) => {
    if (!(element.tabIndex >= 0)) return false
    if (element.closest('[inert]')) return false
    if (element.getClientRects().length === 0) return false
    const style = window.getComputedStyle(element)
    return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse'
  })
}

export function GuidedShopper({
  variant,
  fonts = bundledFonts,
  onExit,
  onSubmit,
  restore,
  allowActiveFontFallback = true,
}: GuidedShopperProps) {
  const controller = useGuidedShopper(variant, fonts, restore, allowActiveFontFallback)
  const submission = useShopperSubmission({
    session: controller.session,
    name: controller.name,
    nameLayerId: controller.targetId,
    fonts,
    validation: controller.validation,
    fontsSettled: controller.fontsSettled,
    fontsSettledNow: controller.fontsAreSettled,
    onSubmit,
  })
  const rootRef = useRef<HTMLDivElement>(null)
  const reviewButtonRef = useRef<HTMLButtonElement>(null)
  const previousStep = useRef(submission.step)
  const { validation, session, selectedId, selectedEntry, edit, undo, redo } = controller
  const step = submission.step
  const navigationLocked =
    submission.isSubmitting || submission.status === 'preview' || submission.status === 'success'
  const product =
    session.preset.variant.name.trim() || session.preset.variant.id.trim() || 'Current merchant draft'
  const nameInvalid = validation.blockers.some(
    (blocker) =>
      ['example-only', 'blank', 'over-limit', 'stale-name', 'invalid-target'].includes(blocker.code) ||
      (blocker.code === 'font' && blocker.layerId === controller.targetId),
  )
  const nameError = validation.blockers.some((blocker) => blocker.code === 'over-limit')
    ? 'This name is too long. Try a shorter name.'
    : validation.blockers.some((blocker) => blocker.code === 'blank')
      ? 'Enter a nonblank name.'
      : validation.blockers.some(
            (blocker) => blocker.code === 'font' && blocker.layerId === controller.targetId,
          )
        ? 'Choose an allowed bundled font.'
        : validation.blockers.some((blocker) => blocker.code === 'stale-name')
          ? 'The preview has not updated to this name yet.'
          : 'Enter a name to replace the example.'

  useEffect(() => {
    if (previousStep.current === 'review' && step === 'edit') reviewButtonRef.current?.focus()
    previousStep.current = step
  }, [step])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      event.stopPropagation()
      if (event.key === 'Tab') {
        const dialog = rootRef.current?.closest<HTMLElement>('[role="dialog"]')
        if (!dialog) return
        const focusable = focusableControls(dialog)
        if (!focusable.length) {
          event.preventDefault()
          return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const current = document.activeElement
        if (!(current instanceof Element) || current === dialog || !dialog.contains(current)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
          return
        }
        if (event.shiftKey && current === first) {
          event.preventDefault()
          last.focus()
          return
        }
        if (!event.shiftKey && current === last) {
          event.preventDefault()
          first.focus()
          return
        }
        return
      }
      const modifier = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (modifier && key === 'z') {
        event.preventDefault()
        if (navigationLocked) return
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (modifier && key === 'y') {
        event.preventDefault()
        if (navigationLocked) return
        redo()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        onExit()
        return
      }
      if (modifier || event.altKey) return
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]'))
        return
      if (navigationLocked || step !== 'edit') return
      if (!selectedEntry || selectedEntry.permissions?.move !== true) return
      event.preventDefault()
      const stepSize = event.shiftKey ? 5 : 1
      const dx = event.key === 'ArrowLeft' ? -stepSize : event.key === 'ArrowRight' ? stepSize : 0
      const dy = event.key === 'ArrowUp' ? -stepSize : event.key === 'ArrowDown' ? stepSize : 0
      const layer = selectedEntry.layer
      edit(
        {
          type: 'move',
          layerId: selectedId,
          x: Math.round((layer.x + dx) * 100) / 100,
          y: Math.round((layer.y + dy) * 100) / 100,
        },
        { merge: `move-keys:${selectedId}` },
      )
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [edit, navigationLocked, onExit, redo, selectedEntry, selectedId, step, undo])

  const finishData = [
    ...(controller.selectedFinish
      ? []
      : [
          {
            value: '',
            label: controller.finishes.length ? 'Choose a finish' : 'No finish offered',
            disabled: true,
          },
        ]),
    ...controller.finishes.map((option) => ({ value: option.id, label: guidedFinishLabel(option) })),
  ]
  const finishColor =
    controller.selectedFinish?.color && /^#[0-9a-f]{6}$/i.test(controller.selectedFinish.color)
      ? controller.selectedFinish.color
      : undefined

  const currentFont = controller.targetLayer?.font
  const currentFontName = typeof currentFont === 'string' ? currentFont : ''
  const customFont = typeof currentFont === 'string' ? undefined : currentFont
  const currentFontOffered =
    !!currentFontName && controller.offeredFonts.includes(currentFontName as FontName)
  const fontPlaceholder = customFont
    ? `${customFont.name.trim() || 'Custom font'} — choose a bundled font`
    : currentFontName
      ? `${currentFontName} — choose an allowed font`
      : 'Choose a bundled font'
  const fontData = [
    ...(currentFontOffered ? [] : [{ value: '', label: fontPlaceholder, disabled: true }]),
    ...controller.offeredFonts.map((font) => ({ value: font, label: font })),
  ]
  const reviewFinishLabel = controller.selectedFinish
    ? guidedFinishLabel(controller.selectedFinish)
    : session.finishId
  const reviewFontLabel = customFont
    ? customFont.name.trim() || 'Custom font'
    : currentFontName || 'Choose a bundled font'
  const secondaryArtwork = validation.blockers.find(
    (blocker) =>
      blocker.code === 'invalid-artwork' && !!blocker.layerId && blocker.layerId !== controller.targetId,
  )
  const secondaryArtworkError = secondaryArtwork?.layerId
    ? (validation.measured.find((row) => row.layer.id === secondaryArtwork.layerId)?.error ?? '')
    : ''
  const secondaryBlank = validation.blockers.some(
    (blocker) => blocker.code === 'blank' && !!blocker.layerId && blocker.layerId !== controller.targetId,
  )
  const reviewHelp = controller.fontStatus.loading
    ? 'Wait for the fonts to finish loading before reviewing.'
    : secondaryArtwork && /enter a caption/i.test(secondaryArtworkError)
      ? 'Another caption is blank, so the design cannot be exported. Add wording to it in the shopper preview or remove it in merchant authoring before reviewing.'
      : secondaryArtwork
        ? 'Another caption or layer cannot be engraved. Fix or remove it in the shopper preview or merchant authoring before reviewing.'
        : secondaryBlank
          ? 'Another required caption is blank. Add its wording in the shopper preview before reviewing.'
          : validation.blockers.some((blocker) => blocker.code === 'invalid-artwork')
            ? 'Check the fit feedback for artwork that cannot be exported before reviewing.'
            : 'Complete a valid name and choose an available finish to review.'

  return (
    <div
      className="guided-shopper"
      ref={rootRef}
      data-guided-shopper
      data-shopper-step={step}
      data-shopper-valid={validation.valid ? 'true' : 'false'}
      data-target-layer={controller.targetId}
    >
      <header className="guided-header">
        <div className="guided-heading">
          <span className="guided-mark" aria-hidden="true">
            <Sparkles />
          </span>
          <div>
            <p className="guided-kicker">Shopper flow{step === 'review' ? ' · Review' : ''}</p>
            <h1 id="shopper-preview-title">Shopper preview</h1>
            <p className="guided-subtitle">{product} · Preview only; exiting returns to shopper preview.</p>
          </div>
        </div>
        <div className="guided-actions">
          <Button
            size="xs"
            variant="default"
            leftSection={<Undo2 />}
            disabled={!controller.canUndo || navigationLocked}
            title="Undo (Ctrl+Z)"
            onClick={() => undo()}
          >
            Undo
          </Button>
          <Button
            size="xs"
            variant="default"
            leftSection={<Redo2 />}
            disabled={!controller.canRedo || navigationLocked}
            title="Redo (Ctrl+Shift+Z or Ctrl+Y)"
            onClick={() => redo()}
          >
            Redo
          </Button>
          <Button
            size="xs"
            variant="light"
            color="dark"
            leftSection={<X />}
            aria-label="Exit shopper flow"
            onClick={onExit}
          >
            Exit shopper flow
          </Button>
        </div>
      </header>

      {(controller.fontStatus.loading ||
        controller.fontStatus.error ||
        (controller.missingFont && !controller.fontStatus.loading)) && (
        <div className="shopper-notices guided-notices">
          {controller.fontStatus.loading && (
            <p className="shopper-notice" role="status">
              Loading bundled lettering fonts…
            </p>
          )}
          {controller.fontStatus.error && (
            <p className="shopper-notice warning" role="alert">
              {controller.fontStatus.error}
            </p>
          )}
          {!controller.fontStatus.loading && !controller.fontStatus.error && controller.missingFont && (
            <p className="shopper-notice warning" role="alert">
              A required lettering font is unavailable.
            </p>
          )}
        </div>
      )}

      <div className="guided-body">
        <div className="guided-preview">
          <ShopperCanvas
            preset={session.preset}
            measured={controller.measured}
            area={controller.area}
            fonts={fonts}
            selectedId={selectedId}
            onSelect={controller.select}
            onEdit={edit}
            footer={false}
            readOnly={step === 'review'}
          />
        </div>

        <aside className="guided-panel" aria-label="Shopper flow controls">
          {step === 'edit' ? (
            <>
              <ShopperName
                value={controller.name}
                exampleText={controller.exampleText}
                disabled={controller.fontBlocked}
                fontBlocked={controller.fontBlocked}
                invalid={nameInvalid}
                errorText={nameError}
                onChange={controller.setName}
              />

              <FitFeedback
                validation={validation}
                targetId={controller.targetId}
                hasFinishes={controller.finishes.length > 0}
              />

              <section className="guided-options" aria-labelledby="guided-options-heading">
                <h2 id="guided-options-heading">Finish and font</h2>
                {controller.finishes.length > 0 && (
                  <div className="guided-finish-row">
                    <NativeSelect
                      label="Finish"
                      size="sm"
                      value={controller.selectedFinish ? controller.selectedFinish.id : ''}
                      data={finishData}
                      onChange={(event) => {
                        const value = event.currentTarget.value
                        if (value) controller.changeFinish(value)
                      }}
                    />
                    {finishColor && (
                      <span
                        className="shopper-swatch"
                        style={{ backgroundColor: finishColor }}
                        aria-label={
                          (controller.selectedFinish?.name.trim() ||
                            controller.selectedFinish?.id ||
                            'Selected finish') + ' color'
                        }
                      />
                    )}
                  </div>
                )}
                <NativeSelect
                  label="Font"
                  size="sm"
                  value={currentFontOffered ? currentFontName : ''}
                  data={fontData}
                  disabled={controller.fontStatus.loading}
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    if (value) void controller.changeFont(value as FontName)
                  }}
                />
              </section>

              {controller.canResetPlacement && (
                <div className="guided-placement">
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<RotateCcw />}
                    disabled={submission.isSubmitting}
                    onClick={() => controller.resetPlacement()}
                  >
                    Reset placement
                  </Button>
                </div>
              )}

              <div className="guided-edit-actions">
                <Button
                  ref={reviewButtonRef}
                  size="sm"
                  disabled={!submission.canReview}
                  onClick={() => submission.openReview()}
                >
                  Review design
                </Button>
                {!submission.canReview && <p className="guided-help">{reviewHelp}</p>}
              </div>
            </>
          ) : controller.targetLayer && controller.name !== null ? (
            <ShopperConfirmation
              name={controller.name}
              targetLayer={controller.targetLayer}
              finishLabel={reviewFinishLabel}
              finishColor={finishColor}
              fontLabel={reviewFontLabel}
              confirmed={submission.confirmed}
              onConfirmedChange={submission.setConfirmed}
              canConfirm={
                validation.valid &&
                controller.fontsSettled &&
                !submission.isSubmitting &&
                submission.result === null
              }
              canSubmit={submission.canSubmit}
              submitting={submission.isSubmitting}
              status={submission.status}
              error={submission.error}
              result={submission.result}
              onBack={() => submission.backToEdit()}
              onSubmit={() => submission.submit()}
            />
          ) : null}
        </aside>
      </div>
    </div>
  )
}
