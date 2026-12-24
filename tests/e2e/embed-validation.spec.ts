import { expect } from '@playwright/test'
import { test } from './fixtures'
import { chainringDraft, pinnedFontSessionData, variantFromDraft } from '../embed-fixtures'
import { EmbedBackend, capturePageErrors, embedUrl, openEmbed, openEmbedHarness } from './embed-helpers'
import { fillName } from './shopper-guided-helpers'
import { artworkPathData, waitForShopperFonts } from './shopper-helpers'
import {
  checkConfirmation,
  confirmCheckbox,
  openReview,
  reviewName,
  submitDesignButton,
  submitError,
  successSubmitResult,
} from './shopper-submission-helpers'

test('embed fails closed on missing or invalid pinned fonts and renders alternate pinned WOFF outlines', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  await backend.install(page)
  const pageErrors = capturePageErrors(page)

  // Default pinned WOFFs render the baseline outline.
  const defaultRoot = await openEmbed(page, editorUrl)
  const defaultPaths = await artworkPathData(defaultRoot, 'caption')
  expect(defaultPaths.length).toBeGreaterThan(0)

  // Alternate pinned WOFF bytes for Inter change the rendered outline even
  // though the active editor bundle is still available in the page.
  const alternate = pinnedFontSessionData(variant, { alternateFamily: 'Inter' })
  backend.openQueue.push({
    kind: 'ok',
    variant,
    assets: alternate.assets,
    manifest: alternate.manifest,
  })
  const alternateRoot = await openEmbed(page, editorUrl)
  const alternatePaths = await artworkPathData(alternateRoot, 'caption')
  expect(alternatePaths.length).toBeGreaterThan(0)
  expect(alternatePaths).not.toEqual(defaultPaths)
  await fillName(alternateRoot, 'ALPIN')
  await openReview(alternateRoot)
  expect(await reviewName(alternateRoot).textContent()).toBe('ALPIN')

  // Missing pinned fonts fail closed with the friendly error state and never
  // fall back to the active editor fonts or render the shopper flow.
  backend.openQueue.push({ kind: 'ok', variant, assets: [], manifest: {} })
  await page.goto(embedUrl(editorUrl))
  const errorState = page.locator('[data-embed-state="error"]')
  const expectedError = "The published preset's pinned lettering fonts could not be loaded. Try again later."
  await expect(errorState).toBeVisible()
  await expect(errorState).toContainText(expectedError)
  await expect(errorState).toHaveAttribute('role', 'alert')
  await expect(page.locator('[data-guided-shopper]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Review design', exact: true })).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  expect(backend.openCalls).toHaveLength(3)

  // Malformed pinned assets (wrong media type) fail closed the same way.
  const invalidAssets = structuredClone(alternate.assets) as unknown as Array<Record<string, unknown>>
  const firstAsset = invalidAssets[0]
  const mutatedAssets = [{ ...firstAsset, mediaType: 'application/octet-stream' }, ...invalidAssets.slice(1)]
  backend.openQueue.push({
    kind: 'ok',
    variant,
    assets: mutatedAssets,
    manifest: alternate.manifest,
  })
  const retry = page.getByRole('button', { name: 'Try again', exact: true })
  await retry.click()
  await expect.poll(() => backend.openCalls.length).toBe(4)
  await expect(errorState).toBeVisible()
  await expect(errorState).toContainText(expectedError)
  await expect(page.locator('[data-guided-shopper]')).toHaveCount(0)

  // A valid retry recovers into the normal shopper UI.
  backend.openQueue.push({ kind: 'ok', variant })
  await retry.click()
  const recoveredRoot = page.locator('[data-guided-shopper]')
  await expect(recoveredRoot).toBeVisible()
  await waitForShopperFonts(recoveredRoot)
  await expect(errorState).toHaveCount(0)
  expect(backend.openCalls).toHaveLength(5)
  expect(pageErrors).toEqual([])
})

test('cart response validation failures show an accessible error, keep input and never post submitted', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  await backend.install(page)
  const harness = await openEmbedHarness(page, editorUrl)
  const { root } = harness

  await fillName(root, 'ALPIN')
  await openReview(root)
  await checkConfirmation(root)

  const invalidBodies = [
    { lineId: 'line-1', updated: false },
    { ok: false, lineId: 'line-1', updated: false },
    { ok: 'true', lineId: 'line-1', updated: false },
    { ok: 1, lineId: 'line-1', updated: false },
    { ok: true, lineId: 'line-1' },
    { ok: true, lineId: 'line-1', updated: 'false' },
    { ok: true, updated: false },
    { ok: true, lineId: '', updated: false },
    { ok: true, lineId: 42, updated: false },
  ]
  for (const body of invalidBodies) {
    backend.cartQueue.push({ kind: 'http', status: 200, body })
    await submitDesignButton(root).click()
    await expect(submitError(root)).toBeVisible()
    await expect(submitError(root)).toContainText('Could not submit this design:')
    await expect(submitError(root)).toContainText('Your details are unchanged.')
    expect(await reviewName(root).textContent()).toBe('ALPIN')
    await expect(confirmCheckbox(root)).toBeChecked()
    await expect(submitDesignButton(root)).toBeEnabled()
    expect(await harness.messages()).toEqual([])
    expect(backend.cartLines.size).toBe(0)
    expect(backend.submitCalls).toHaveLength(1)
    expect(backend.cartCalls.length).toBeGreaterThanOrEqual(1)
  }

  // Retrying after the rejected cart responses succeeds with the same
  // validated submission and posts one submitted message.
  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  await expect(submitError(root)).toHaveCount(0)
  const messages = await harness.messages()
  expect(messages).toHaveLength(1)
  expect(messages[0]).toMatchObject({
    type: 'engraving:submitted',
    lineId: 'line-1',
    updated: false,
  })
  expect(backend.submitCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(invalidBodies.length + 1)
  expect(backend.cartLines.size).toBe(1)
  expect(backend.cartLines.get('line-1')).toMatchObject({ name: 'ALPIN', finishId: 'satin' })
})

test('embed fails closed with a secure-context error when Web Crypto subtle is unavailable', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  await backend.install(page)
  await page.addInitScript(() => {
    const cryptoObj = (globalThis as unknown as { crypto?: Record<string, unknown> }).crypto
    if (!cryptoObj) return
    try {
      Object.defineProperty(cryptoObj, 'subtle', { configurable: true, value: undefined })
    } catch {
      // Try the prototype below.
    }
    const proto = Object.getPrototypeOf(cryptoObj) as object | null
    if (proto) {
      try {
        Object.defineProperty(proto, 'subtle', { configurable: true, get: () => undefined })
      } catch {
        // The page check below reports whether the override took effect.
      }
    }
  })
  await page.goto(embedUrl(editorUrl))
  expect(
    await page.evaluate(
      () => typeof (globalThis as unknown as { crypto?: { subtle?: unknown } }).crypto?.subtle,
    ),
  ).toBe('undefined')
  const errorState = page.locator('[data-embed-state="error"]')
  await expect(errorState).toBeVisible()
  await expect(errorState).toContainText(
    'Pinned lettering fonts can only be verified in a secure context (HTTPS or localhost). Open this storefront over HTTPS or localhost and try again.',
  )
  await expect(errorState).toHaveAttribute('role', 'alert')
  await expect(page.locator('[data-guided-shopper]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Review design', exact: true })).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  expect(backend.openCalls).toHaveLength(1)
  expect(backend.submitCalls).toHaveLength(0)
  expect(backend.cartCalls).toHaveLength(0)
})

test('stale notice stays across a failed cart retry and clears after fresh successful submission in a persistent parent', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const sessionA = '10000000-0000-4000-8000-0000000000a1'
  const sessionB = '10000000-0000-4000-8000-0000000000b2'
  const revisionA = '20000000-0000-4000-8000-0000000000a1'
  const revisionB = '20000000-0000-4000-8000-0000000000b2'
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  backend.openQueue.push(
    { kind: 'ok', sessionId: sessionA, revisionId: revisionA, variant },
    { kind: 'ok', sessionId: sessionB, revisionId: revisionB, variant },
  )
  backend.submissionQueue.push({ kind: 'http', status: 409, body: { error: 'revision_stale' } })
  backend.cartQueue.push({
    kind: 'http',
    status: 502,
    body: { ok: false, error: 'verification_failed' },
  })
  await backend.install(page)
  const harness = await openEmbedHarness(page, editorUrl)
  const { root } = harness
  await page.evaluate(() => {
    ;(window as unknown as { __persistMarker?: string }).__persistMarker = 'kept'
  })

  await fillName(root, 'ALPIN')
  await openReview(root)
  await checkConfirmation(root)
  await submitDesignButton(root).click()
  const notice = harness.frame.locator('[data-embed-notice="stale"]')
  await expect(notice).toBeVisible()
  await expect(root).toHaveAttribute('data-shopper-step', 'edit')
  expect(backend.openCalls).toHaveLength(2)
  expect(backend.submitCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(0)

  await openReview(root)
  await checkConfirmation(root)
  await submitDesignButton(root).click()
  await expect(submitError(root)).toBeVisible()
  await expect(submitError(root)).toContainText('the cart could not verify this submitted design')
  await expect(notice).toBeVisible()
  await expect(successSubmitResult(root)).toHaveCount(0)
  expect(await harness.messages()).toEqual([])
  expect(backend.submitCalls).toHaveLength(2)
  expect(backend.cartCalls).toHaveLength(1)

  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  await expect(notice).toHaveCount(0)
  await expect(submitError(root)).toHaveCount(0)
  expect(backend.submitCalls).toHaveLength(2)
  expect(backend.cartCalls).toHaveLength(2)
  const messages = await harness.messages()
  expect(messages).toHaveLength(1)
  expect(messages[0]).toMatchObject({
    type: 'engraving:submitted',
    lineId: 'line-1',
    updated: false,
    sessionId: sessionB,
    revisionId: revisionB,
  })
  expect(await page.evaluate(() => (window as unknown as { __persistMarker?: string }).__persistMarker)).toBe(
    'kept',
  )
})

test('edit cart response requires the exact lineId and updated true before success', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  backend.cartLines.set('line-existing', {
    lineId: 'line-existing',
    sessionId: 'seed-session',
    submissionId: 'seed-submission',
    name: 'OLD 56',
    finishId: 'satin',
  })
  await backend.install(page)
  const harness = await openEmbedHarness(page, editorUrl, { lineId: 'line-existing' })
  const { root } = harness

  await fillName(root, 'ALPIN')
  await openReview(root)
  await checkConfirmation(root)

  for (const body of [
    { ok: true, lineId: 'line-other', updated: true },
    { ok: true, lineId: 'line-existing', updated: false },
    { ok: true, lineId: 'line-existing' },
  ]) {
    backend.cartQueue.push({ kind: 'http', status: 200, body })
    await submitDesignButton(root).click()
    await expect(submitError(root)).toBeVisible()
    await expect(submitError(root)).toContainText('Your details are unchanged.')
    expect(await reviewName(root).textContent()).toBe('ALPIN')
    await expect(confirmCheckbox(root)).toBeChecked()
    expect(await harness.messages()).toEqual([])
    expect(backend.cartLines.get('line-existing')).toMatchObject({ name: 'OLD 56' })
    expect(backend.submitCalls).toHaveLength(1)
  }

  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  const messages = await harness.messages()
  expect(messages).toHaveLength(1)
  expect(messages[0]).toMatchObject({
    type: 'engraving:submitted',
    lineId: 'line-existing',
    updated: true,
  })
  expect(backend.cartLines.get('line-existing')).toMatchObject({ name: 'ALPIN', finishId: 'satin' })
  expect(backend.cartCalls.at(-1)?.body).toMatchObject({ lineId: 'line-existing' })
})
