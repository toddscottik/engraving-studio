import { expect, test, type Page } from '@playwright/test'
import { makeJpeg } from '../export-photo-fixtures'

type BrowserDecodeResult = { ok: true; width: number; height: number } | { ok: false; error: string }

async function decodeInChromium(
  page: Page,
  bytes: Uint8Array,
  type: 'image/jpeg' | 'image/png',
): Promise<BrowserDecodeResult> {
  return page.evaluate(
    async ({ base64, mime }) => {
      try {
        const binary = atob(base64)
        const raw = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) {
          raw[index] = binary.charCodeAt(index)
        }
        const bitmap = await createImageBitmap(new Blob([raw], { type: mime }))
        const result = { ok: true as const, width: bitmap.width, height: bitmap.height }
        bitmap.close()
        return result
      } catch (error) {
        return { ok: false as const, error: String(error) }
      }
    },
    { base64: Buffer.from(bytes).toString('base64'), mime: type },
  )
}

test('Chromium decodes the valid baseline JPEG fixture and rejects malformed fake-scan fixtures', async ({
  page,
}) => {
  const valid = await decodeInChromium(page, makeJpeg({ width: 40, height: 20 }), 'image/jpeg')
  expect(valid).toEqual({ ok: true, width: 40, height: 20 })

  const oriented = await decodeInChromium(
    page,
    makeJpeg({ width: 40, height: 20, orientation: 6, endian: 'big' }),
    'image/jpeg',
  )
  expect(oriented).toEqual({ ok: true, width: 20, height: 40 })
  const mirrored = await decodeInChromium(
    page,
    makeJpeg({ width: 40, height: 20, orientation: 2 }),
    'image/jpeg',
  )
  expect(mirrored).toEqual({ ok: true, width: 40, height: 20 })

  const restart = await decodeInChromium(
    page,
    makeJpeg({ width: 40, height: 20, restartInterval: 2 }),
    'image/jpeg',
  )
  expect(restart).toEqual({ ok: true, width: 40, height: 20 })

  for (const [label, bytes] of [
    [
      'missing DQT/DHT fake scan',
      makeJpeg({ width: 40, height: 20, omitDqt: true, dht: { dc: null, ac: null } }),
    ],
    ['missing DQT only', makeJpeg({ width: 40, height: 20, omitDqt: true })],
    [
      'overfull Huffman table',
      makeJpeg({
        width: 40,
        height: 20,
        dht: { dc: { counts: [3], symbols: [0, 0, 0] } },
      }),
    ],
    ['truncated before EOI', makeJpeg({ width: 40, height: 20 }).subarray(0, -2)],
  ] as const) {
    const result = await decodeInChromium(page, bytes, 'image/jpeg')
    expect(result.ok, `${label} must fail Chromium decode`).toBe(false)
  }
})
