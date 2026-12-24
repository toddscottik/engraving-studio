import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  captionWordingWithinLimits,
  exceedsCodePointLimit,
  isBlankWording,
  maximumRawCaptionCodePoints,
} from '../../src/shopper/limits.ts'

test('R1-03 exceedsCodePointLimit matches Array.from code-point semantics for raw, astral and surrogate text', () => {
  assert.equal(maximumRawCaptionCodePoints, 128)
  assert.equal(exceedsCodePointLimit('', 0), false)
  assert.equal(exceedsCodePointLimit('a', 0), true)
  assert.equal(exceedsCodePointLimit('', 128), false)
  assert.equal(exceedsCodePointLimit('a'.repeat(128), 128), false)
  assert.equal(exceedsCodePointLimit('a'.repeat(129), 128), true)

  const samples = [
    '',
    'a',
    'a'.repeat(127),
    'a'.repeat(128),
    'a'.repeat(129),
    '😀'.repeat(64),
    '😀'.repeat(128),
    '😀'.repeat(129),
    'a😀b'.repeat(50),
    '\uD800',
    '\uDC00',
    'a\uD800b',
    '😀\uD800',
    '\uDC00😀',
    '\uD800\uDC00',
    'e\u0301'.repeat(64),
    'e\u0301'.repeat(65),
    'Cafe\u0301 56',
  ]
  for (const text of samples) {
    for (const limit of [0, 1, 2, 63, 64, 65, 127, 128, 129]) {
      assert.equal(
        exceedsCodePointLimit(text, limit),
        Array.from(text).length > limit,
        `${JSON.stringify(text)} at ${limit}`,
      )
    }
  }
})

test('R1-03 captionWordingWithinLimits scans the raw cap first and normalizes only bounded raw text', () => {
  const nfd64 = 'e\u0301'.repeat(64)
  assert.equal(Array.from(nfd64).length, 128)
  assert.equal(Array.from(nfd64.normalize()).length, 64)
  assert.equal(captionWordingWithinLimits(nfd64, 64), true)
  assert.equal(captionWordingWithinLimits(nfd64, 63), false)

  const rawOver = 'e\u0301'.repeat(65)
  assert.equal(Array.from(rawOver).length, 130)
  assert.equal(Array.from(rawOver.normalize()).length, 65)
  assert.equal(captionWordingWithinLimits(rawOver, 128), false)
  assert.equal(captionWordingWithinLimits(rawOver, 65), false)

  const astral128 = '😀'.repeat(128)
  assert.equal(Array.from(astral128).length, 128)
  assert.equal(astral128.length, 256)
  assert.equal(captionWordingWithinLimits(astral128, 128), true)
  assert.equal(captionWordingWithinLimits(astral128, 127), false)
  assert.equal(captionWordingWithinLimits('😀'.repeat(129), 128), false)

  assert.equal(captionWordingWithinLimits('a'.repeat(128), 128), true)
  assert.equal(captionWordingWithinLimits('a'.repeat(129), 128), false)
  assert.equal(captionWordingWithinLimits('', 1), true)
  assert.equal(captionWordingWithinLimits('\uD800'.repeat(128), 128), true)
  assert.equal(captionWordingWithinLimits('\uD800'.repeat(129), 128), false)

  const originalNormalize = String.prototype.normalize
  let normalizeCalls = 0
  String.prototype.normalize = function (this: string, form?: string) {
    normalizeCalls += 1
    return originalNormalize.call(this, form)
  }
  try {
    assert.equal(captionWordingWithinLimits('a'.repeat(129), 128), false)
    assert.equal(normalizeCalls, 0, 'over-limit raw text must not be normalized')
    assert.equal(captionWordingWithinLimits('😀'.repeat(129), 128), false)
    assert.equal(normalizeCalls, 0, 'over-limit astral text must not be normalized')
    assert.equal(captionWordingWithinLimits('A'.repeat(128), 128), true)
    assert.equal(normalizeCalls, 1, 'bounded raw text is normalized once')
    assert.equal(captionWordingWithinLimits('Cafe\u0301 56', 7), true)
    assert.equal(normalizeCalls, 2)
  } finally {
    String.prototype.normalize = originalNormalize
  }
})

test('R1-03 isBlankWording matches trim semantics across ASCII and Unicode whitespace', () => {
  const samples = [
    '',
    ' ',
    '   ',
    '\t\n\r\f\v',
    ' \t\n ',
    '\u00a0',
    '\u1680',
    '\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a',
    '\u2028',
    '\u2029',
    '\u202f',
    '\u205f',
    '\u3000',
    '\ufeff',
    ' \u3000\u00a0\t',
    '\u200b',
    ' a ',
    'ALPINE',
    '0',
    '\u0000',
    ' \u0000 ',
    'Cafe\u0301',
  ]
  for (const text of samples) {
    assert.equal(isBlankWording(text), text.trim().length === 0, JSON.stringify(text))
  }
  assert.equal(isBlankWording(' '.repeat(1024 * 1024)), true)
})
