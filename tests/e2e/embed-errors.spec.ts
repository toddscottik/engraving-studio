import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { test } from './fixtures'
import {
  captionLayer,
  captionRules,
  chainringDraft,
  permissions,
  starting,
  variantFromDraft,
} from '../embed-fixtures'
import { EmbedBackend, capturePageErrors, embedPath, embedUrl, openEmbed } from './embed-helpers'
import { chooseFinish, fillName, guidedFinish, guidedFont, guidedName } from './shopper-guided-helpers'
import { button, handleGroup, shopperCanvas, waitForShopperFonts } from './shopper-helpers'
import {
  backToEditButton,
  checkConfirmation,
  confirmCheckbox,
  openReview,
  reviewFinish,
  reviewFont,
  reviewName,
  reviewPlacement,
  reviewSection,
  submitDesignButton,
  submitError,
  successSubmitResult,
} from './shopper-submission-helpers'

const SESSION_A = '10000000-0000-4000-8000-0000000000a1'
const SESSION_B = '10000000-0000-4000-8000-0000000000b2'
const REVISION_A = '20000000-0000-4000-8000-0000000000a1'
const REVISION_B = '20000000-0000-4000-8000-0000000000b2'
const staleNotice =
  'The store updated this preset while you were submitting. Your details were kept where the new rules allow. Check the updated preview and confirm again.'

test('409 revision_stale opens a fresh session, restores permitted input, requires review/confirmation and never resubmits the old session', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variantA = variantFromDraft(chainringDraft(), 'black')
  const variantB = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variantA)
  backend.openQueue.push(
    { kind: 'ok', sessionId: SESSION_A, revisionId: REVISION_A, variant: variantA },
    { kind: 'ok', sessionId: SESSION_B, revisionId: REVISION_B, variant: variantB },
  )
  backend.submissionQueue.push({ kind: 'http', status: 409, body: { error: 'revision_stale' } })
  await backend.install(page)
  const pageErrors = capturePageErrors(page)

  const root = await openEmbed(page, editorUrl)
  await chooseFinish(root, 'satin')
  await fillName(root, 'ALPIN')
  await guidedFont(root).selectOption('Oswald')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await waitForShopperFonts(root)
  await shopperCanvas(root).focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(2 -85) rotate(0)')
  await openReview(root)
  expect(await reviewName(root).textContent()).toBe('ALPIN')
  await expect(reviewPlacement(root)).toContainText('X 2 mm')
  await expect(reviewFinish(root)).toContainText('Satin silver')
  await expect(reviewFont(root)).toHaveText('Oswald')
  await checkConfirmation(root)
  await expect(submitDesignButton(root)).toBeEnabled()
  await submitDesignButton(root).click()

  const notice = page.locator('[data-embed-notice="stale"]')
  await expect(notice).toBeVisible()
  await expect(notice).toHaveText(staleNotice)
  await expect(notice).toHaveAttribute('role', 'status')
  await expect(page.locator('[data-embed-state="ready"]')).toBeVisible()
  await expect(root).toHaveAttribute('data-shopper-step', 'edit')
  await waitForShopperFonts(root)
  await expect(root).toHaveAttribute('data-shopper-valid', 'true')

  expect(backend.openCalls).toHaveLength(2)
  expect(backend.submitCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(0)
  expect(backend.cartLines.size).toBe(0)
  expect(backend.submissions.size).toBe(0)
  const firstSubmit = backend.submitCalls[0]
  expect(firstSubmit.body).toEqual({
    sessionId: SESSION_A,
    revisionId: REVISION_A,
    targetLayerId: 'caption',
    name: 'ALPIN',
    finishId: 'satin',
    edits: [
      { type: 'move', layerId: 'caption', x: 2, y: -85 },
      { type: 'font', layerId: 'caption', font: 'Oswald' },
    ],
  })

  // Restored permitted input is back in the edit step without auto-submitting.
  await expect(guidedName(root)).toHaveValue('ALPIN')
  await expect(guidedFinish(root)).toHaveValue('satin')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(2 -85) rotate(0)')
  await expect(reviewSection(root)).toHaveCount(0)
  await expect(confirmCheckbox(root)).toHaveCount(0)
  await expect(submitDesignButton(root)).toHaveCount(0)
  await expect(submitError(root)).toHaveCount(0)
  expect(backend.submitCalls).toHaveLength(1)

  // Review is unconfirmed and requires a fresh deliberate confirmation.
  await openReview(root)
  await expect(reviewSection(root)).toBeVisible()
  expect(await reviewName(root).textContent()).toBe('ALPIN')
  await expect(reviewPlacement(root)).toContainText('X 2 mm')
  await expect(reviewFinish(root)).toContainText('Satin silver')
  await expect(reviewFont(root)).toHaveText('Oswald')
  await expect(confirmCheckbox(root)).not.toBeChecked()
  await expect(submitDesignButton(root)).toBeDisabled()
  await submitDesignButton(root).evaluate((element) => (element as HTMLButtonElement).click())
  expect(backend.submitCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(0)

  await checkConfirmation(root)
  await expect(submitDesignButton(root)).toBeEnabled()
  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  await expect(notice).toHaveCount(0)
  expect(backend.submitCalls).toHaveLength(2)
  const secondSubmit = backend.submitCalls[1]
  expect(secondSubmit.body).toEqual({
    sessionId: SESSION_B,
    revisionId: REVISION_B,
    targetLayerId: 'caption',
    name: 'ALPIN',
    finishId: 'satin',
    edits: [
      { type: 'move', layerId: 'caption', x: 2, y: -85 },
      { type: 'font', layerId: 'caption', font: 'Oswald' },
    ],
  })
  expect(
    backend.submitCalls.filter((call) => (call.body as { sessionId: string }).sessionId === SESSION_A),
  ).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(1)
  expect(backend.cartCalls[0].body).toMatchObject({ sessionId: SESSION_B })
  expect(backend.cartLines.size).toBe(1)
  expect([...backend.cartLines.values()][0]).toMatchObject({
    name: 'ALPIN',
    finishId: 'satin',
  })
  expect(pageErrors).toEqual([])
})

test('stale refresh failures never resubmit the old session and a later fresh-session retry requires review again', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variantA = variantFromDraft(chainringDraft(), 'black')
  const variantB = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variantA)
  backend.openQueue.push(
    { kind: 'ok', sessionId: SESSION_A, revisionId: REVISION_A, variant: variantA },
    { kind: 'network' },
    { kind: 'http', status: 503, body: { error: 'service_unavailable' } },
    { kind: 'ok', sessionId: SESSION_B, revisionId: REVISION_B, variant: variantB },
  )
  backend.submissionQueue.push({ kind: 'http', status: 409, body: { error: 'revision_stale' } })
  await backend.install(page)

  const root = await openEmbed(page, editorUrl)
  await chooseFinish(root, 'satin')
  await fillName(root, 'ALPIN')
  await guidedFont(root).selectOption('Oswald')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await waitForShopperFonts(root)
  await openReview(root)
  await checkConfirmation(root)
  await submitDesignButton(root).click()

  const refreshErrorMessage =
    'Could not submit this design: the preset changed, but an updated personalization session could not be opened. Your details are unchanged. Please try again.'
  await expect(submitError(root)).toHaveText(refreshErrorMessage)
  await expect(submitError(root)).toHaveAttribute('role', 'alert')
  expect(await reviewName(root).textContent()).toBe('ALPIN')
  await expect(reviewPlacement(root)).toContainText('X 0 mm')
  await expect(reviewFinish(root)).toContainText('Satin silver')
  await expect(reviewFont(root)).toHaveText('Oswald')
  await expect(confirmCheckbox(root)).toBeChecked()
  await expect(page.locator('[data-embed-notice="stale"]')).toHaveCount(0)
  expect(backend.openCalls).toHaveLength(2)
  expect(backend.submitCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(0)
  expect(backend.sessions.has(SESSION_B)).toBe(false)

  // Once a session is marked stale, retrying only opens a fresh session; the
  // old session must never be posted to again even when the refresh fails.
  await submitDesignButton(root).click()
  await expect(submitError(root)).toHaveText(refreshErrorMessage)
  expect(await reviewName(root).textContent()).toBe('ALPIN')
  await expect(reviewPlacement(root)).toContainText('X 0 mm')
  await expect(reviewFinish(root)).toContainText('Satin silver')
  await expect(reviewFont(root)).toHaveText('Oswald')
  await expect(confirmCheckbox(root)).toBeChecked()
  await expect(page.locator('[data-embed-notice="stale"]')).toHaveCount(0)
  expect(backend.openCalls).toHaveLength(3)
  expect(backend.submitCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(0)
  expect(backend.sessions.has(SESSION_B)).toBe(false)

  // The next retry succeeds opening the fresh session and remounts unconfirmed.
  await submitDesignButton(root).click()
  const notice = page.locator('[data-embed-notice="stale"]')
  await expect(notice).toBeVisible()
  await expect(notice).toHaveText(staleNotice)
  await expect(root).toHaveAttribute('data-shopper-step', 'edit')
  await waitForShopperFonts(root)
  await expect(guidedName(root)).toHaveValue('ALPIN')
  await expect(guidedFinish(root)).toHaveValue('satin')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await expect(reviewSection(root)).toHaveCount(0)
  await expect(submitError(root)).toHaveCount(0)
  expect(backend.openCalls).toHaveLength(4)
  expect(backend.submitCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(0)
  expect(backend.sessions.has(SESSION_B)).toBe(true)

  await openReview(root)
  await expect(reviewSection(root)).toBeVisible()
  expect(await reviewName(root).textContent()).toBe('ALPIN')
  await expect(reviewFinish(root)).toContainText('Satin silver')
  await expect(reviewFont(root)).toHaveText('Oswald')
  await expect(confirmCheckbox(root)).not.toBeChecked()
  await expect(submitDesignButton(root)).toBeDisabled()
  await checkConfirmation(root)
  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  expect(backend.submitCalls).toHaveLength(2)
  expect(backend.submitCalls[1].body).toEqual({
    sessionId: SESSION_B,
    revisionId: REVISION_B,
    targetLayerId: 'caption',
    name: 'ALPIN',
    finishId: 'satin',
    edits: [{ type: 'font', layerId: 'caption', font: 'Oswald' }],
  })
  expect(
    backend.submitCalls.filter((call) => (call.body as { sessionId: string }).sessionId === SESSION_A),
  ).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(1)
  expect(backend.cartCalls[0].body).toMatchObject({ sessionId: SESSION_B })
  expect(backend.cartLines.size).toBe(1)
  expect([...backend.cartLines.values()][0]).toMatchObject({
    name: 'ALPIN',
    finishId: 'satin',
  })
})

test('stale restore keeps new revision defaults for fields the shopper never changed', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const draftA = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', font: 'Inter', x: 0, y: -85, curved: true, radius: 85 }),
        permissions({ move: true }),
        captionRules(6, ['Inter', 'Oswald'], true),
      ),
    ],
  })
  const draftB = chainringDraft({
    startingLayers: [
      starting(
        captionLayer('caption', { text: 'ALPINE', font: 'Oswald', x: 2, y: -85, curved: true, radius: 85 }),
        permissions({ move: true }),
        captionRules(6, ['Inter', 'Oswald'], true),
      ),
    ],
  })
  const variantA = variantFromDraft(draftA, 'satin')
  const variantB = variantFromDraft(draftB, 'black')
  const backend = new EmbedBackend(variantA)
  backend.openQueue.push(
    { kind: 'ok', sessionId: SESSION_A, revisionId: REVISION_A, variant: variantA },
    { kind: 'ok', sessionId: SESSION_B, revisionId: REVISION_B, variant: variantB },
  )
  backend.submissionQueue.push({ kind: 'http', status: 409, body: { error: 'revision_stale' } })
  await backend.install(page)
  const pageErrors = capturePageErrors(page)

  const root = await openEmbed(page, editorUrl)
  await fillName(root, 'ALPIN')
  await openReview(root)
  await checkConfirmation(root)
  await submitDesignButton(root).click()

  await expect(page.locator('[data-embed-notice="stale"]')).toBeVisible()
  await expect(root).toHaveAttribute('data-shopper-step', 'edit')
  await waitForShopperFonts(root)
  // The shopper only edited the name: x=2/Oswald/Black oxide are new defaults.
  await expect(guidedName(root)).toHaveValue('ALPIN')
  await expect(guidedFinish(root)).toHaveValue('black')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(2 -85) rotate(0)')
  await expect(root).toHaveAttribute('data-shopper-valid', 'true')
  expect(backend.submitCalls).toHaveLength(1)

  await openReview(root)
  expect(await reviewName(root).textContent()).toBe('ALPIN')
  await expect(reviewPlacement(root)).toContainText('X 2 mm')
  await expect(reviewFinish(root)).toContainText('Black oxide')
  await expect(reviewFont(root)).toHaveText('Oswald')
  await checkConfirmation(root)
  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  expect(backend.submitCalls).toHaveLength(2)
  expect(backend.submitCalls[1].body).toEqual({
    sessionId: SESSION_B,
    revisionId: REVISION_B,
    targetLayerId: 'caption',
    name: 'ALPIN',
    finishId: 'black',
    edits: [],
  })
  expect(pageErrors).toEqual([])
})

test('stale restore replays only the edited move axis while keeping fresh Y, font and finish defaults', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variantA = variantFromDraft(chainringDraft(), 'satin')
  const variantB = variantFromDraft(
    chainringDraft({
      startingLayers: [
        starting(
          captionLayer('caption', {
            text: 'ALPINE',
            font: 'Oswald',
            x: 2,
            y: -90,
            curved: true,
            radius: 85,
          }),
          permissions({ move: true }),
          captionRules(6, ['Inter', 'Oswald'], true),
        ),
      ],
    }),
    'black',
  )
  const backend = new EmbedBackend(variantA)
  backend.openQueue.push(
    { kind: 'ok', sessionId: SESSION_A, revisionId: REVISION_A, variant: variantA },
    { kind: 'ok', sessionId: SESSION_B, revisionId: REVISION_B, variant: variantB },
  )
  backend.submissionQueue.push({ kind: 'http', status: 409, body: { error: 'revision_stale' } })
  await backend.install(page)
  const pageErrors = capturePageErrors(page)

  const root = await openEmbed(page, editorUrl)
  await fillName(root, 'ALPIN')
  await shopperCanvas(root).focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await openReview(root)
  await expect(reviewPlacement(root)).toContainText('X 1 mm')
  await checkConfirmation(root)
  await submitDesignButton(root).click()

  const notice = page.locator('[data-embed-notice="stale"]')
  await expect(notice).toBeVisible()
  await expect(root).toHaveAttribute('data-shopper-step', 'edit')
  await waitForShopperFonts(root)
  await expect(root).toHaveAttribute('data-shopper-valid', 'true')
  await expect(guidedName(root)).toHaveValue('ALPIN')
  // The shopper never chose finish/font/Y; those keep the fresh revision defaults.
  await expect(guidedFinish(root)).toHaveValue('black')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(1 -90) rotate(0)')

  await openReview(root)
  expect(await reviewName(root).textContent()).toBe('ALPIN')
  await expect(reviewPlacement(root)).toContainText('X 1 mm')
  await expect(reviewPlacement(root)).toContainText('Y -90 mm')
  await expect(reviewFinish(root)).toContainText('Black oxide')
  await expect(reviewFont(root)).toHaveText('Oswald')
  await checkConfirmation(root)
  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  await expect(notice).toHaveCount(0)

  expect(backend.submitCalls).toHaveLength(2)
  expect(backend.submitCalls[1].body).toEqual({
    sessionId: SESSION_B,
    revisionId: REVISION_B,
    targetLayerId: 'caption',
    name: 'ALPIN',
    finishId: 'black',
    edits: [{ type: 'move', layerId: 'caption', x: 1, y: -90 }],
  })
  expect(pageErrors).toEqual([])
})

test('stale restore when the fresh revision moves the required target to another caption', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variantA = variantFromDraft(
    chainringDraft({
      startingLayers: [
        starting(
          captionLayer('caption-a', {
            text: 'ALPHA',
            x: 0,
            y: -85,
            size: 8,
            font: 'Inter',
            curved: true,
            direction: 'up',
            radius: 85,
          }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald'], true),
        ),
        starting(
          captionLayer('caption-b', {
            text: 'BRAVO',
            x: 0,
            y: -78,
            size: 8,
            font: 'Inter',
            curved: false,
          }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald']),
        ),
      ],
    }),
    'satin',
  )
  const variantB = variantFromDraft(
    chainringDraft({
      startingLayers: [
        starting(
          captionLayer('caption-a', {
            text: 'FRESH',
            x: 4,
            y: -86,
            size: 8,
            font: 'Inter',
            curved: true,
            direction: 'up',
            radius: 85,
          }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald']),
        ),
        starting(
          captionLayer('caption-b', {
            text: 'CLUB',
            x: 0,
            y: -78,
            size: 8,
            font: 'Inter',
            curved: false,
          }),
          permissions({ move: true }),
          captionRules(18, ['Inter', 'Oswald'], true),
        ),
      ],
    }),
    'satin',
  )
  const backend = new EmbedBackend(variantA)
  backend.openQueue.push(
    { kind: 'ok', sessionId: SESSION_A, revisionId: REVISION_A, variant: variantA },
    { kind: 'ok', sessionId: SESSION_B, revisionId: REVISION_B, variant: variantB },
  )
  backend.submissionQueue.push({ kind: 'http', status: 409, body: { error: 'revision_stale' } })
  await backend.install(page)
  const pageErrors = capturePageErrors(page)

  const root = await openEmbed(page, editorUrl)
  await expect(root).toHaveAttribute('data-target-layer', 'caption-a')
  await fillName(root, 'ALPHA 56')
  await shopperCanvas(root).focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(root, 'caption-a')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await openReview(root)
  expect(await reviewName(root).textContent()).toBe('ALPHA 56')
  await checkConfirmation(root)
  await submitDesignButton(root).click()

  const notice = page.locator('[data-embed-notice="stale"]')
  await expect(notice).toBeVisible()
  await expect(root).toHaveAttribute('data-shopper-step', 'edit')
  await expect(root).toHaveAttribute('data-target-layer', 'caption-b')
  await waitForShopperFonts(root)
  await expect(guidedName(root)).toHaveValue('ALPHA 56')
  // A moved on X only; fresh Y=-86 is kept. A's wording stays fresh FRESH,
  // while the fresh required target B receives the raw name once. The exact
  // outgoing request below proves no former-target wording edit is emitted.
  await expect(handleGroup(root, 'caption-b')).toHaveAttribute('transform', 'translate(0 -78) rotate(0)')
  await expect(root).toHaveAttribute('data-shopper-valid', 'true')
  await expect(reviewSection(root)).toHaveCount(0)
  await expect(confirmCheckbox(root)).toHaveCount(0)
  await expect(submitDesignButton(root)).toHaveCount(0)

  await openReview(root)
  expect(await reviewName(root).textContent()).toBe('ALPHA 56')
  await expect(reviewSection(root)).toBeVisible()
  await expect(confirmCheckbox(root)).not.toBeChecked()
  await expect(submitDesignButton(root)).toBeDisabled()
  await checkConfirmation(root)
  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  await expect(notice).toHaveCount(0)

  expect(backend.submitCalls).toHaveLength(2)
  const second = backend.submitCalls[1]
  expect(second.body).toEqual({
    sessionId: SESSION_B,
    revisionId: REVISION_B,
    targetLayerId: 'caption-b',
    name: 'ALPHA 56',
    finishId: 'satin',
    edits: [{ type: 'move', layerId: 'caption-a', x: 1, y: -86 }],
  })
  expect(backend.cartLines.get('line-1')).toMatchObject({ name: 'ALPHA 56' })
  expect(pageErrors).toEqual([])
})

test('409 session_mismatch and revision_mismatch show an error without refreshing or discarding input', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  backend.submissionQueue.push(
    { kind: 'http', status: 409, body: { error: 'session_mismatch' } },
    { kind: 'http', status: 409, body: { error: 'revision_mismatch' } },
  )
  await backend.install(page)

  const root = await openEmbed(page, editorUrl)
  await chooseFinish(root, 'black')
  await fillName(root, 'ALPIN')
  await guidedFont(root).selectOption('Oswald')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await waitForShopperFonts(root)
  await shopperCanvas(root).focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await openReview(root)
  await checkConfirmation(root)

  const expectedMessage =
    'Could not submit this design: the personalization session did not match this design; reload the page and try again. Your details are unchanged. Please try again.'
  for (const attempt of [1, 2]) {
    await submitDesignButton(root).click()
    await expect(submitError(root)).toHaveText(expectedMessage)
    await expect(submitError(root)).toHaveAttribute('role', 'alert')
    expect(await reviewName(root).textContent()).toBe('ALPIN')
    await expect(reviewPlacement(root)).toContainText('X 1 mm')
    await expect(reviewFinish(root)).toContainText('Black oxide')
    await expect(reviewFont(root)).toHaveText('Oswald')
    await expect(confirmCheckbox(root)).toBeChecked()
    await expect(submitDesignButton(root)).toBeEnabled()
    await expect(page.locator('[data-embed-notice="stale"]')).toHaveCount(0)
    expect(backend.openCalls).toHaveLength(1)
    expect(backend.submitCalls).toHaveLength(attempt)
    expect(backend.cartCalls).toHaveLength(0)
    expect(backend.sessions.size).toBe(1)
  }

  await backToEditButton(root).click()
  await expect(guidedName(root)).toHaveValue('ALPIN')
  await expect(guidedFinish(root)).toHaveValue('black')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await expect(submitError(root)).toHaveCount(0)
})

test('config errors render a same-origin error state without requests and session-open failures retry cleanly', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  await backend.install(page)

  await page.goto(
    new URL(embedPath({ shopId: null, variantId: 'ring-56t', cartUrl: '/cart.php' }), editorUrl).href,
  )
  await expect(page.locator('[data-embed-state="error"]')).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Embed configuration needs a valid shopId.')
  await expect(page.getByRole('heading', { name: 'Personalization unavailable' })).toBeVisible()
  await page.goto(new URL(embedPath({ apiBase: 'https://evil.example/api' }), editorUrl).href)
  await expect(page.locator('[data-embed-state="error"]')).toBeVisible()
  await expect(page.locator('[data-embed-state="error"]')).toContainText('apiBase must be same-origin')
  await page.goto(new URL(embedPath({ cartUrl: null }), editorUrl).href)
  await expect(page.locator('[data-embed-state="error"]')).toContainText(
    'Embed configuration needs a same-origin cartUrl.',
  )
  await page.goto(new URL(embedPath({ lineId: 'bad/id' }), editorUrl).href)
  await expect(page.locator('[data-embed-state="error"]')).toContainText(
    'Embed configuration has an invalid lineId.',
  )
  const origin = new URL(editorUrl)
  await page.goto(new URL(embedPath({ apiBase: `${origin.origin}//evil.test/api` }), editorUrl).href)
  await expect(page.locator('[data-embed-state="error"]')).toContainText(
    'apiBase must be a same-origin path without a double leading slash.',
  )
  await page.goto(new URL(embedPath({ cartUrl: `//${origin.host}//cart.php` }), editorUrl).href)
  await expect(page.locator('[data-embed-state="error"]')).toContainText(
    'cartUrl must be a same-origin path without a double leading slash.',
  )
  await page.goto(new URL(embedPath({ cartUrl: '\\\\evil.example\\cart.php' }), editorUrl).href)
  await expect(page.locator('[data-embed-state="error"]')).toContainText('cartUrl must be same-origin')
  expect(backend.serviceCalls).toHaveLength(0)

  backend.openQueue.push(
    { kind: 'network' },
    { kind: 'http', status: 503, body: { error: 'service_unavailable' } },
    { kind: 'http', status: 404, body: { error: 'variant_not_published' } },
    {
      kind: 'http',
      status: 201,
      body: {
        sessionId: SESSION_A,
        revisionId: REVISION_A,
        shopId: 'workshop-a',
        variantId: 'ring-56t',
        content: { kind: 'merchant-variant', version: 1, units: 'mm' },
      },
    },
    {
      kind: 'http',
      status: 201,
      body: {
        sessionId: SESSION_A,
        revisionId: REVISION_A,
        shopId: 'workshop-b',
        variantId: 'ring-56t',
        content: variant,
      },
    },
  )
  await page.goto(embedUrl(editorUrl))
  const errorState = page.locator('[data-embed-state="error"]')
  const retry = page.getByRole('button', { name: 'Try again', exact: true })
  const expectedMessages = [
    'Personalization is temporarily unavailable. Check your connection and try again.',
    'Personalization is temporarily unavailable. Try again shortly.',
    'Personalization is not available for this product yet.',
    'The published preset could not be loaded. Try again later.',
    'The service returned an unexpected personalization session.',
  ]
  for (const message of expectedMessages) {
    await expect(errorState).toBeVisible()
    await expect(errorState).toContainText(message)
    await expect(errorState).toHaveAttribute('role', 'alert')
    await expect(retry).toBeVisible()
    const before = backend.openCalls.length
    await retry.click()
    await expect.poll(() => backend.openCalls.length).toBe(before + 1)
  }
  await expect(page.locator('[data-embed-state="ready"]')).toBeVisible()
  await expect(page.locator('[data-guided-shopper]')).toBeVisible()
  await expect(errorState).toHaveCount(0)
  expect(backend.openCalls).toHaveLength(6)
})

test('embed posts same-origin submitted/exit parent messages, exits, restarts and adds a fresh cart line', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  await backend.install(page)
  const harness = `<!doctype html><html><body>
    <iframe id="engraving-embed" src="${embedPath()}"></iframe>
    <div id="engraving-placeholder" hidden></div>
    <script>
      window.__embedMessages = [];
      window.addEventListener('message', function (event) {
        if (event.origin !== window.location.origin) return;
        var frame = document.getElementById('engraving-embed');
        if (!frame || event.source !== frame.contentWindow) return;
        window.__embedMessages.push(event.data);
      });
    </script>
  </body></html>`
  await page.route('**/embed-harness.html', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: harness }),
  )
  await page.goto(new URL('/embed-harness.html', editorUrl).href)
  const frame = page.frameLocator('#engraving-embed')
  const root = frame.locator('[data-guided-shopper]')
  await expect(frame.locator('[data-embed-state="ready"]')).toBeVisible()
  await expect(root).toBeVisible()
  await waitForShopperFonts(root)

  const messages = () =>
    page.evaluate(() => (window as unknown as { __embedMessages: unknown[] }).__embedMessages)
  await button(root, 'Exit shopper flow').click()
  await expect(frame.locator('[data-embed-state="exited"]')).toBeVisible()
  await expect(frame.locator('[data-embed-state="exited"]')).toContainText('Personalization closed')
  await expect
    .poll(messages)
    .toEqual([{ type: 'engraving:exit', shopId: 'workshop-a', variantId: 'ring-56t' }])
  expect(backend.openCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(0)

  await frame.getByRole('button', { name: 'Start a new personalization', exact: true }).click()
  await expect(frame.locator('[data-embed-state="ready"]')).toBeVisible()
  await waitForShopperFonts(frame.locator('[data-guided-shopper]'))
  await expect.poll(() => backend.openCalls.length).toBe(2)

  const freshRoot = frame.locator('[data-guided-shopper]')
  await chooseFinish(freshRoot, 'satin')
  await fillName(freshRoot, 'ALPIN')
  await openReview(freshRoot)
  expect(await reviewName(freshRoot).textContent()).toBe('ALPIN')
  await checkConfirmation(freshRoot)
  await submitDesignButton(freshRoot).click()
  await expect(successSubmitResult(freshRoot)).toHaveText('Design submitted.')

  const session = [...backend.sessions.values()][1]
  const submissionId = [...backend.submissions.keys()][0]
  const posted = await messages()
  expect(posted).toHaveLength(2)
  expect(posted[1]).toEqual({
    type: 'engraving:submitted',
    shopId: 'workshop-a',
    variantId: 'ring-56t',
    lineId: 'line-1',
    updated: false,
    sessionId: session.sessionId,
    revisionId: session.revisionId,
    submissionId,
  })
  expect(Object.keys(posted[1] as object).sort()).toEqual([
    'lineId',
    'revisionId',
    'sessionId',
    'shopId',
    'submissionId',
    'type',
    'updated',
    'variantId',
  ])
  expect(backend.cartCalls).toHaveLength(1)
  expect(backend.cartCalls[0].body).toEqual({ sessionId: session.sessionId, submissionId })
  expect(backend.cartLines.size).toBe(1)
})

test('storefront store.js validates origin/source and real CSS hides the exited iframe', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const storeScript = readFileSync('examples/php-store/public/store.js', 'utf8')
  const storeStyles = readFileSync('examples/php-store/public/store.css', 'utf8')
  expect(storeStyles).toContain('.embed-frame[hidden]')
  const html = `<!doctype html><html><body>
    <link rel="stylesheet" href="/store-styles.css">
    <script>
      sessionStorage.setItem('storeReloads', String(Number(sessionStorage.getItem('storeReloads') || '0') + 1));
    </script>
    <iframe id="engraving-embed" class="embed-frame" title="Engraving personalization" src="about:blank"></iframe>
    <div id="engraving-placeholder" class="embed-message" hidden><h2>Personalization closed</h2><p>Placeholder</p></div>
    <script src="/store-script.js"></script>
  </body></html>`
  await page.route('**/store-test.html', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html }),
  )
  await page.route('**/store-script.js', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: storeScript }),
  )
  await page.route('**/store-styles.css', (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: storeStyles }),
  )
  await page.goto(new URL('/store-test.html', editorUrl).href)
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('storeReloads'))).toBe('1')

  const state = () =>
    page.evaluate(() => {
      const frame = document.getElementById('engraving-embed') as HTMLIFrameElement
      const placeholder = document.getElementById('engraving-placeholder') as HTMLElement
      const frameBox = frame.getBoundingClientRect()
      const placeholderBox = placeholder.getBoundingClientRect()
      return {
        frameHidden: frame.hidden,
        placeholderHidden: placeholder.hidden,
        frameDisplay: getComputedStyle(frame).display,
        placeholderDisplay: getComputedStyle(placeholder).display,
        frameHeight: frameBox.height,
        placeholderHeight: placeholderBox.height,
        placeholderWidth: placeholderBox.width,
      }
    })
  const dispatch = (kind: 'wrong-source' | 'wrong-origin' | 'valid-exit') =>
    page
      .evaluate((mode) => {
        const frame = document.getElementById('engraving-embed') as HTMLIFrameElement
        const source = frame.contentWindow
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'engraving:exit' },
            origin: mode === 'wrong-origin' ? 'https://evil.example' : window.location.origin,
            source: mode === 'wrong-source' ? window : source,
          }),
        )
      }, kind)
      .catch(() => undefined)

  const initial = await state()
  expect(initial).toMatchObject({
    frameHidden: false,
    placeholderHidden: true,
    placeholderDisplay: 'none',
  })
  expect(initial.frameDisplay).not.toBe('none')
  expect(initial.frameHeight).toBeGreaterThan(0)

  await dispatch('wrong-source')
  expect(await state()).toMatchObject({
    frameHidden: false,
    placeholderHidden: true,
    frameDisplay: initial.frameDisplay,
  })
  await dispatch('wrong-origin')
  expect(await state()).toMatchObject({
    frameHidden: false,
    placeholderHidden: true,
    frameDisplay: initial.frameDisplay,
  })
  await dispatch('valid-exit')
  const exited = await state()
  expect(exited).toMatchObject({
    frameHidden: true,
    placeholderHidden: false,
    frameDisplay: 'none',
    frameHeight: 0,
  })
  expect(exited.placeholderDisplay).not.toBe('none')
  expect(exited.placeholderHeight).toBeGreaterThan(0)
  expect(exited.placeholderWidth).toBeGreaterThan(0)
  expect(
    await page.evaluate(() => document.getElementById('engraving-placeholder')?.getAttribute('role')),
  ).toBe('status')

  const loaded = page.waitForEvent('load')
  await page.evaluate(() => {
    setTimeout(() => {
      const frame = document.getElementById('engraving-embed') as HTMLIFrameElement
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'engraving:submitted' },
          origin: window.location.origin,
          source: frame.contentWindow,
        }),
      )
    }, 0)
  })
  await loaded
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('storeReloads'))).toBe('2')
})

test('embed error boundary renders the friendly fallback instead of a blank page', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  await page.goto(new URL('/tests/fixtures/embed-boundary.html', editorUrl).href)
  const fallback = page.locator('[data-embed-state="error"]')
  await expect(fallback).toBeVisible()
  await expect(fallback).toHaveAttribute('role', 'alert')
  await expect(fallback).toContainText('Personalization unavailable')
  await expect(fallback).toContainText(
    'The personalization editor could not be displayed. Reload to try again.',
  )
  await expect(page.getByRole('button', { name: 'Reload', exact: true })).toBeVisible()
})
