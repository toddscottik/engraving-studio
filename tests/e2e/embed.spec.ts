import { expect } from '@playwright/test'
import { test } from './fixtures'
import { chainringDraft, variantFromDraft } from '../embed-fixtures'
import {
  EmbedBackend,
  captureConsoleErrors,
  capturePageErrors,
  openEmbed,
  type ServiceCall,
} from './embed-helpers'
import {
  DESKTOP,
  MOBILE,
  chooseFinish,
  expectLocatorWithinViewport,
  expectNoHorizontalOverflow,
  fillName,
  guidedFinish,
  guidedFont,
  guidedName,
} from './shopper-guided-helpers'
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

function strictSubmissionKeys(call: ServiceCall): string[] {
  return Object.keys(call.body as object).sort()
}

const forbiddenSubmissionKeys = [
  'preset',
  'variant',
  'face',
  'surface',
  'sector',
  'provenance',
  'valid',
  'fit',
  'blockers',
  'hashes',
  'measured',
]

function expectNoClientClaims(call: ServiceCall): void {
  const serialized = JSON.stringify(call.body)
  for (const key of forbiddenSubmissionKeys) {
    expect(serialized, `submission body must not include ${key}`).not.toContain(`"${key}"`)
  }
}

for (const [label, viewport] of [
  ['desktop', DESKTOP],
  ['phone 390x844', MOBILE],
] as const) {
  test(`embed happy path on ${label}: same shopper UI, strict bodies and cart line`, async ({
    page,
    editorUrl,
  }) => {
    test.setTimeout(120_000)
    await page.setViewportSize(viewport)
    const variant = variantFromDraft(chainringDraft(), 'black')
    const backend = new EmbedBackend(variant)
    await backend.install(page)
    const pageErrors = capturePageErrors(page)
    const consoleErrors = captureConsoleErrors(page)

    const root = await openEmbed(page, editorUrl)
    await expect(page.locator('[data-embed-state="ready"]')).toHaveAttribute('data-embed-shop', 'workshop-a')
    await expect(page.locator('[data-embed-state="ready"]')).toHaveAttribute('data-embed-variant', 'ring-56t')
    await expect(root).toHaveAttribute('data-shopper-step', 'edit')
    await expectNoHorizontalOverflow(page, root, viewport)

    await chooseFinish(root, 'satin')
    await fillName(root, 'ALPIN')
    await guidedFont(root).selectOption('Oswald')
    await expect(guidedFont(root)).toHaveValue('Oswald')
    await waitForShopperFonts(root)
    await shopperCanvas(root).focus()
    await page.keyboard.press('ArrowRight')
    await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
    await expectNoHorizontalOverflow(page, root, viewport)

    await openReview(root)
    expect(await reviewName(root).textContent()).toBe('ALPIN')
    await expect(reviewPlacement(root)).toContainText('X 1 mm')
    await expect(reviewFinish(root)).toContainText('Satin silver')
    await expect(reviewFont(root)).toHaveText('Oswald')
    await expect(confirmCheckbox(root)).not.toBeChecked()
    await expect(submitDesignButton(root)).toBeDisabled()
    await submitDesignButton(root).evaluate((element) => (element as HTMLButtonElement).click())
    expect(backend.submitCalls).toHaveLength(0)
    await expectNoHorizontalOverflow(page, root, viewport)
    if (viewport.width <= 560) {
      await expectLocatorWithinViewport(button(root, 'Exit shopper flow'), viewport, 'Exit')
    }

    await submitDesignButton(root).scrollIntoViewIfNeeded()
    await checkConfirmation(root)
    await expect(submitDesignButton(root)).toBeEnabled()
    await submitDesignButton(root).scrollIntoViewIfNeeded()
    await submitDesignButton(root).click()
    await expect(successSubmitResult(root)).toHaveText('Design submitted.')
    await expect(submitError(root)).toHaveCount(0)
    await expectNoHorizontalOverflow(page, root, viewport)

    expect(backend.sessions.size).toBe(1)
    const session = [...backend.sessions.values()][0]
    expect(backend.openCalls).toHaveLength(1)
    const openCall = backend.openCalls[0]
    expect(openCall.method).toBe('POST')
    expect(openCall.path).toBe('/api/engraving/shops/workshop-a/variants/ring-56t/shopper-sessions')
    expect(openCall.headers['content-type']).toBe('application/json')
    expect(openCall.headers.accept).toBe('application/json')
    expect(openCall.bodyText).toBe('{}')

    expect(backend.submitCalls).toHaveLength(1)
    const submit = backend.submitCalls[0]
    expect(submit.method).toBe('POST')
    expect(submit.path).toBe(
      `/api/engraving/shops/workshop-a/variants/ring-56t/shopper-sessions/${session.sessionId}/submissions`,
    )
    expect(submit.headers['content-type']).toBe('application/json')
    expect(strictSubmissionKeys(submit)).toEqual([
      'edits',
      'finishId',
      'name',
      'revisionId',
      'sessionId',
      'targetLayerId',
    ])
    expect(submit.body).toEqual({
      sessionId: session.sessionId,
      revisionId: session.revisionId,
      targetLayerId: 'caption',
      name: 'ALPIN',
      finishId: 'satin',
      edits: [
        { type: 'move', layerId: 'caption', x: 1, y: -85 },
        { type: 'font', layerId: 'caption', font: 'Oswald' },
      ],
    })
    expectNoClientClaims(submit)

    expect(backend.cartCalls).toHaveLength(1)
    const cart = backend.cartCalls[0]
    expect(cart.method).toBe('POST')
    expect(cart.path).toBe('/cart.php')
    expect(cart.headers['content-type']).toBe('application/json')
    expect(Object.keys(cart.body as object).sort()).toEqual(['sessionId', 'submissionId'])
    const submissionId = [...backend.submissions.keys()][0]
    expect(submissionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    expect(cart.body).toEqual({ sessionId: session.sessionId, submissionId })
    expect(backend.cartLines.size).toBe(1)
    const line = [...backend.cartLines.values()][0]
    expect(line.name).toBe('ALPIN')
    expect(line.finishId).toBe('satin')
    expect(line.submissionId).toBe(submissionId)
    expect(pageErrors).toEqual([])
    expect(consoleErrors).toEqual([])
  })
}

test('two names in separate sessions become independent cart lines and edit/reconfirm replaces one line only', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'satin')
  const backend = new EmbedBackend(variant)
  await backend.install(page)
  const pageErrors = capturePageErrors(page)

  async function addLine(name: string, finishId: string) {
    const root = await openEmbed(page, editorUrl)
    await chooseFinish(root, finishId)
    await fillName(root, name)
    await openReview(root)
    expect(await reviewName(root).textContent()).toBe(name)
    await checkConfirmation(root)
    await submitDesignButton(root).click()
    await expect(successSubmitResult(root)).toHaveText('Design submitted.')
    return root
  }

  await addLine('ALPHA', 'satin')
  expect(backend.sessions.size).toBe(1)
  expect(backend.submissions.size).toBe(1)
  expect(backend.cartLines.size).toBe(1)
  await addLine('BRAVO', 'black')
  expect(backend.sessions.size).toBe(2)
  expect(backend.submissions.size).toBe(2)
  expect(backend.cartLines.size).toBe(2)
  const lines = [...backend.cartLines.values()]
  const lineA = lines.find((line) => line.name === 'ALPHA')
  const lineB = lines.find((line) => line.name === 'BRAVO')
  expect(lineA).toBeDefined()
  expect(lineB).toBeDefined()
  expect(lineA?.lineId).not.toBe(lineB?.lineId)
  expect(lineA?.finishId).toBe('satin')
  expect(lineB?.finishId).toBe('black')

  const submitCalls = backend.submitCalls
  expect(submitCalls).toHaveLength(2)
  expect(submitCalls[0].body).toMatchObject({ name: 'ALPHA', finishId: 'satin' })
  expect(submitCalls[1].body).toMatchObject({ name: 'BRAVO', finishId: 'black' })
  const sessionIds = submitCalls.map((call) => (call.body as { sessionId: string }).sessionId)
  expect(new Set(sessionIds).size).toBe(2)
  const submissionIds = [...backend.submissions.keys()]
  expect(new Set(submissionIds).size).toBe(2)
  expect(backend.cartCalls).toHaveLength(2)
  for (const call of backend.cartCalls) {
    expect(Object.keys(call.body as object).sort()).toEqual(['sessionId', 'submissionId'])
  }

  // Edit lineA with lineId in the embed configuration: only that line changes.
  const editRoot = await openEmbed(page, editorUrl, { lineId: lineA!.lineId })
  await expect(page.locator('[data-embed-state="ready"]')).toHaveAttribute('data-embed-line', lineA!.lineId)
  await chooseFinish(editRoot, 'satin')
  await fillName(editRoot, 'CHARLI')
  await openReview(editRoot)
  expect(await reviewName(editRoot).textContent()).toBe('CHARLI')
  await checkConfirmation(editRoot)
  await submitDesignButton(editRoot).click()
  await expect(successSubmitResult(editRoot)).toHaveText('Design submitted.')

  expect(backend.sessions.size).toBe(3)
  expect(backend.submissions.size).toBe(3)
  expect(backend.cartLines.size).toBe(2)
  expect(backend.cartCalls).toHaveLength(3)
  const editCart = backend.cartCalls[2]
  expect(Object.keys(editCart.body as object).sort()).toEqual(['lineId', 'sessionId', 'submissionId'])
  expect((editCart.body as { lineId: string }).lineId).toBe(lineA!.lineId)
  const updatedA = backend.cartLines.get(lineA!.lineId)
  const untouchedB = backend.cartLines.get(lineB!.lineId)
  expect(updatedA).toMatchObject({ lineId: lineA!.lineId, name: 'CHARLI', finishId: 'satin' })
  expect(updatedA?.submissionId).not.toBe(lineA!.submissionId)
  expect(untouchedB).toEqual(lineB)
  const editSubmit = backend.submitCalls[2]
  expect(editSubmit.body).toMatchObject({ name: 'CHARLI', finishId: 'satin' })
  expect((editSubmit.body as { sessionId: string }).sessionId).not.toBe(
    (backend.submitCalls[1].body as { sessionId: string }).sessionId,
  )
  expect(pageErrors).toEqual([])
})

test('submission failures preserve shopper input and a cart failure retries with the same submissionId', async ({
  page,
  editorUrl,
}) => {
  test.setTimeout(120_000)
  const variant = variantFromDraft(chainringDraft(), 'black')
  const backend = new EmbedBackend(variant)
  await backend.install(page)
  const pageErrors = capturePageErrors(page)
  backend.submissionQueue.push(
    { kind: 'network' },
    { kind: 'http', status: 503, body: { error: 'service_unavailable' } },
    {
      kind: 'http',
      status: 422,
      body: {
        error: 'submission_invalid',
        blockers: [
          { code: 'out-of-area', layerId: 'caption', message: '<script>alert(1)</script>' },
          { code: 'edit-rejected', reason: 'permission', message: 'LEAKED DETAIL' },
          { code: 'not-real', message: 'SECRET' },
        ],
        fit: { valid: false },
      },
    },
  )
  backend.cartQueue.push({
    kind: 'http',
    status: 502,
    body: { ok: false, error: 'verification_failed' },
  })

  const root = await openEmbed(page, editorUrl)
  await chooseFinish(root, 'satin')
  await fillName(root, 'ALPIN')
  await guidedFont(root).selectOption('Oswald')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await waitForShopperFonts(root)
  await shopperCanvas(root).focus()
  await page.keyboard.press('ArrowRight')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await openReview(root)
  await checkConfirmation(root)

  async function assertDetailsPreserved() {
    expect(await reviewName(root).textContent()).toBe('ALPIN')
    await expect(reviewPlacement(root)).toContainText('X 1 mm')
    await expect(reviewFinish(root)).toContainText('Satin silver')
    await expect(reviewFont(root)).toHaveText('Oswald')
    await expect(confirmCheckbox(root)).toBeChecked()
    await expect(submitDesignButton(root)).toBeEnabled()
  }

  await submitDesignButton(root).click()
  await expect(submitError(root)).toHaveText(
    'Could not submit this design: the personalization service is temporarily unavailable. Your details are unchanged. Please try again.',
  )
  await expect(submitError(root)).toHaveAttribute('role', 'alert')
  await assertDetailsPreserved()
  expect(backend.submitCalls).toHaveLength(1)
  expect(backend.cartCalls).toHaveLength(0)

  await submitDesignButton(root).click()
  await expect(submitError(root)).toHaveText(
    'Could not submit this design: the personalization service is temporarily unavailable. Your details are unchanged. Please try again.',
  )
  await assertDetailsPreserved()
  expect(backend.submitCalls).toHaveLength(2)
  expect(backend.cartCalls).toHaveLength(0)

  await submitDesignButton(root).click()
  await expect(submitError(root)).toHaveText(
    'Could not submit this design: the server could not validate this design (out-of-area, edit-rejected(permission)). Your details are unchanged. Please try again.',
  )
  const errorText = (await submitError(root).textContent()) ?? ''
  expect(errorText).not.toContain('LEAKED')
  expect(errorText).not.toContain('SECRET')
  expect(errorText).not.toContain('script')
  await assertDetailsPreserved()
  expect(backend.submitCalls).toHaveLength(3)
  expect(backend.cartCalls).toHaveLength(0)

  // The submission succeeds, but the cart rejects the attachment.
  await submitDesignButton(root).click()
  await expect(submitError(root)).toHaveText(
    'Could not submit this design: the cart could not verify this submitted design. Your details are unchanged. Please try again.',
  )
  await assertDetailsPreserved()
  expect(backend.submitCalls).toHaveLength(4)
  expect(backend.cartCalls).toHaveLength(1)
  expect(backend.submissions.size).toBe(1)
  const submissionId = [...backend.submissions.keys()][0]

  // Returning to edit preserves every field and transform; retrying after a
  // fresh review/confirmation reuses the validated submission.
  await expect(backToEditButton(root)).toBeEnabled()
  await backToEditButton(root).click()
  await expect(guidedName(root)).toHaveValue('ALPIN')
  await expect(guidedFinish(root)).toHaveValue('satin')
  await expect(guidedFont(root)).toHaveValue('Oswald')
  await expect(handleGroup(root, 'caption')).toHaveAttribute('transform', 'translate(1 -85) rotate(0)')
  await expect(submitError(root)).toHaveCount(0)
  expect(backend.submitCalls).toHaveLength(4)

  await openReview(root)
  await expect(reviewSection(root)).toBeVisible()
  expect(await reviewName(root).textContent()).toBe('ALPIN')
  await checkConfirmation(root)
  await submitDesignButton(root).click()
  await expect(successSubmitResult(root)).toHaveText('Design submitted.')
  await expect(submitError(root)).toHaveCount(0)

  expect(backend.submitCalls).toHaveLength(4)
  expect(backend.cartCalls).toHaveLength(2)
  expect(backend.cartCalls[1].body).toEqual(backend.cartCalls[0].body)
  expect(backend.cartCalls[1].body).toEqual({
    sessionId: (backend.submitCalls[3].body as { sessionId: string }).sessionId,
    submissionId,
  })
  expect(backend.cartLines.size).toBe(1)
  expect([...backend.cartLines.values()][0]).toMatchObject({
    name: 'ALPIN',
    finishId: 'satin',
    submissionId,
  })
  expect(pageErrors).toEqual([])
})
