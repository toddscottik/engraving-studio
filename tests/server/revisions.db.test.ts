import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  readCurrentRevision,
  readCurrentRevisionPointer,
  readPublishedRevision,
} from '../../server/revisions.ts'
import { integrationSkipReason } from './helpers.ts'
import {
  OTHER_VARIANT_ID,
  SHOP_A,
  SHOP_B,
  TOKEN_A,
  TOKEN_B,
  VARIANT_ID,
  reviewRequestBody,
  sendHttp,
  type HttpResponse,
} from './review-fixtures.ts'
import {
  assertJsonResponse,
  assetsA,
  expectedContentA,
  expectedRevisionSnapshot,
  postPublicationRequest,
  postReviewRequest,
  publicationRequestBody,
  revisionPath,
  variantA,
  withRevisionEnvironment,
  type PublicationSummaryResponse,
  type RecordedReviewResponse,
} from './revision-fixtures.ts'
import { expectedEffectiveAssets } from './font-fixtures.ts'

const skip = integrationSkipReason()

function assertRevisionNotFound(response: HttpResponse): void {
  assertJsonResponse(response, 404)
  assert.deepEqual(response.body, { error: 'revision_not_found' })
}

function assertJsonError(response: HttpResponse, status: number, error: string): void {
  assertJsonResponse(response, status)
  assert.deepEqual(response.body, { error })
}

test('revision GET and repository helpers isolate unknown and cross-scope revisions', { skip }, async () => {
  await withRevisionEnvironment('revision-scope', async ({ pool, baseUrl, errors }) => {
    const assets = assetsA()
    const variant = variantA()
    const effectiveAssets = expectedEffectiveAssets(variant, assets)
    const reviewResponse = await postReviewRequest(baseUrl, reviewRequestBody({ variant, assets }))
    assert.equal(reviewResponse.status, 201, reviewResponse.text)
    const review = reviewResponse.body as RecordedReviewResponse
    const publishResponse = await postPublicationRequest(
      baseUrl,
      publicationRequestBody(variant, assets, { reviewId: review.reviewId }),
    )
    assert.equal(publishResponse.status, 201, publishResponse.text)
    const published = publishResponse.body as PublicationSummaryResponse
    const expectedSnapshot = expectedRevisionSnapshot({
      summary: published,
      content: expectedContentA(),
      assets: effectiveAssets,
    })

    for (const unknownRevisionId of [
      '00000000-0000-0000-0000-000000000000',
      '00000000-0000-4000-8000-000000000000',
    ]) {
      const response = await sendHttp(baseUrl, revisionPath(unknownRevisionId), {
        method: 'GET',
        headers: { authorization: `Bearer ${TOKEN_A}` },
      })
      assertRevisionNotFound(response)
    }

    const wrongVariant = await sendHttp(
      baseUrl,
      revisionPath(published.revisionId, SHOP_A, OTHER_VARIANT_ID),
      { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
    )
    assertRevisionNotFound(wrongVariant)

    const wrongShop = await sendHttp(baseUrl, revisionPath(published.revisionId, SHOP_B, VARIANT_ID), {
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_B}` },
    })
    assertRevisionNotFound(wrongShop)

    const tokenForOtherShop = await sendHttp(baseUrl, revisionPath(published.revisionId), {
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_B}` },
    })
    assertJsonError(tokenForOtherShop, 403, 'forbidden')

    const pathForOtherShop = await sendHttp(baseUrl, revisionPath(published.revisionId, SHOP_B, VARIANT_ID), {
      method: 'GET',
      headers: { authorization: `Bearer ${TOKEN_A}` },
    })
    assertJsonError(pathForOtherShop, 403, 'forbidden')

    const unrelatedRevisionsPath = await sendHttp(
      baseUrl,
      `/shops/${SHOP_A}/variants/${VARIANT_ID}/revisions`,
      { method: 'GET', headers: { authorization: `Bearer ${TOKEN_A}` } },
    )
    assertJsonError(unrelatedRevisionsPath, 404, 'not_found')

    const unknownRevisionId = '00000000-0000-0000-0000-000000000000'
    assert.deepEqual(
      await readPublishedRevision(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
        revisionId: published.revisionId,
      }),
      expectedSnapshot,
    )
    assert.equal(
      await readPublishedRevision(pool, {
        shopId: SHOP_A,
        variantId: OTHER_VARIANT_ID,
        revisionId: published.revisionId,
      }),
      undefined,
    )
    assert.equal(
      await readPublishedRevision(pool, {
        shopId: SHOP_B,
        variantId: VARIANT_ID,
        revisionId: published.revisionId,
      }),
      undefined,
    )
    assert.equal(
      await readPublishedRevision(pool, {
        shopId: SHOP_A,
        variantId: VARIANT_ID,
        revisionId: unknownRevisionId,
      }),
      undefined,
    )
    assert.equal(
      (
        await readCurrentRevisionPointer(pool, {
          shopId: SHOP_A,
          variantId: VARIANT_ID,
        })
      )?.revisionId,
      published.revisionId,
    )
    assert.equal(
      await readCurrentRevisionPointer(pool, { shopId: SHOP_A, variantId: OTHER_VARIANT_ID }),
      undefined,
    )
    assert.equal(await readCurrentRevisionPointer(pool, { shopId: SHOP_B, variantId: VARIANT_ID }), undefined)
    assert.deepEqual(
      await readCurrentRevision(pool, { shopId: SHOP_A, variantId: VARIANT_ID }),
      expectedSnapshot,
    )
    assert.equal(await readCurrentRevision(pool, { shopId: SHOP_A, variantId: OTHER_VARIANT_ID }), undefined)
    assert.equal(await readCurrentRevision(pool, { shopId: SHOP_B, variantId: VARIANT_ID }), undefined)
    assert.deepEqual(errors, [])
  })
})
