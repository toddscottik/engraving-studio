import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'opentype.js'
import paper from 'paper'
import {
  measure,
  toItem,
  type Caption,
  type Fonts,
  type Layer,
  type Measured,
} from '../src/geometry/geometry.ts'
import { engravingArea, type Shape, type Surface } from '../src/geometry/surface.ts'
import template from '../references/chainring/template.json' with { type: 'json' }

type AffectedLetter = { index: number; char: string; outside: string }
type MeasuredWithLetters = Measured & { affectedLetters?: AffectedLetter[] }

const clone = <T>(value: T): T => structuredClone(value)

const photo = {
  name: 'reference.png',
  width: 1600,
  height: 1600,
  src: 'data:image/png;base64,' + readFileSync('tests/fixtures/blank.png', 'base64'),
}

const pixels = Object.values(template.calibration.holeCentersPx).map(([x, y]) => ({ x, y }))
const reference = {
  pixels: pixels.map((point) => ({ ...point })),
  mm: template.calibration.nominalDiameterMm,
}
const holes = pixels.map(({ x, y }) => toItem([x, y], template.calibration))
const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }

function loadFace(family: string, weight = 600) {
  return ['latin', 'cyrillic'].map((subset) => {
    const bytes = readFileSync(
      `node_modules/@fontsource/${family}/files/${family}-${subset}-${weight}-normal.woff`,
    )
    return parse(Uint8Array.from(bytes).buffer)
  })
}

const fonts: Fonts = {
  Inter: loadFace('inter'),
  Oswald: loadFace('oswald'),
}

function circle(center: { x: number; y: number }, radius: number): Shape {
  return {
    kind: 'Circle',
    points: [center, { x: center.x + radius, y: center.y }],
  }
}

function chainringSurface(extraExclusions: Shape[] = []): Surface {
  return {
    photo: clone(photo),
    reference: clone(reference),
    exclusions: [...holes.map((hole) => circle(hole, 5.12)), ...extraExclusions],
    clearance: 0.5,
  }
}

function chainringArea(extraExclusions: Shape[] = []) {
  return engravingArea(chainringSurface(extraExclusions), sector)
}

function caption(text: string, overrides: Partial<Caption> = {}): Caption {
  return {
    id: 'caption',
    type: 'text',
    text,
    color: '#F8F9FA',
    x: 0,
    y: -85,
    rotation: 0,
    size: 10,
    font: 'Inter',
    spacing: 0.4,
    curved: true,
    direction: 'up',
    radius: 85,
    ...overrides,
  }
}

function lettersOf(measured: Measured): AffectedLetter[] | undefined {
  return (measured as MeasuredWithLetters).affectedLetters
}

function fullMeasure(layer: Layer, suppliedFonts: Fonts = fonts) {
  const huge = new paper.Path.Circle(new paper.Point(0, 0), 1000)
  const measured = measure(layer, huge, suppliedFonts)
  assert.equal(measured.valid, true, measured.error || 'full layer must fit the huge area')
  assert.deepEqual(measured.outside, [])
  return measured
}

test('valid curved chainring captions keep full paths and report no affected letters', () => {
  const area = chainringArea()
  for (const font of ['Inter', 'Oswald'] as const) {
    const layer = caption('ALPINE', { font })
    const before = clone(layer)
    const measured = measure(layer, area, fonts)
    assert.equal(measured.valid, true, `${font}: ${measured.error}`)
    assert.equal(measured.error, '')
    assert.deepEqual(measured.outside, [])
    assert.equal(measured.paths.length, 6)

    const full = fullMeasure(layer)
    assert.deepEqual(measured.paths, full.paths, `${font}: full paths must be preserved`)
    assert.deepEqual(lettersOf(measured) ?? [], [], `${font}: no letters cross the area`)
    assert.deepEqual(layer, before)
    assert.equal(layer.text, 'ALPINE')
  }
})

test('spaces advance NFC code-point indices and multiple overhangs map to their own glyph paths', () => {
  const layer = caption('A B C')
  const before = clone(layer)
  const area = chainringArea([circle({ x: 0, y: -88 }, 2.5), circle({ x: 10.5, y: -88.3 }, 2.5)])
  const measured = measure(layer, area, fonts)

  assert.equal(measured.valid, false)
  assert.equal(measured.error, '')
  assert.equal(measured.paths.length, 3)
  assert.equal(measured.outside.length, 2)

  const affected = lettersOf(measured)
  assert.ok(affected, 'text overhangs must expose affectedLetters')
  assert.deepEqual(
    affected.map(({ index, char }) => ({ index, char })),
    [
      { index: 2, char: 'B' },
      { index: 4, char: 'C' },
    ],
  )
  assert.ok(
    affected.every((letter) => letter.char !== ' '),
    'spaces have no glyph overhang',
  )
  assert.deepEqual(
    affected.map((letter) => letter.outside),
    measured.outside,
  )
  for (const [i, letter] of affected.entries()) {
    assert.equal(letter.outside, measured.outside[i])
  }

  const full = fullMeasure(layer)
  assert.deepEqual(measured.paths, full.paths, 'original complete glyph paths must be preserved')
  assert.ok(
    measured.paths.every((path) => !measured.outside.includes(path)),
    'overhang paths must not replace full glyph paths',
  )
  assert.deepEqual(layer, before)
  assert.equal(layer.text, 'A B C')
})

test('Unicode captions map overhangs by NFC code-point index, including combining marks and spaces', () => {
  const area = chainringArea([circle({ x: 10.5, y: -88.3 }, 2.5)])
  const decomposed = 'Cafe\u0301'
  const composed = 'Caf\u00e9'
  assert.equal(Array.from(decomposed).length, 5)
  assert.equal(Array.from(decomposed.normalize()).length, 4)
  assert.notEqual(decomposed, composed)

  const nfdLayer = caption(decomposed)
  const nfdBefore = clone(nfdLayer)
  const nfd = measure(nfdLayer, area, fonts)
  assert.equal(nfd.valid, false)
  assert.equal(nfd.error, '')
  assert.equal(nfd.paths.length, 4)
  assert.equal(nfd.outside.length, 1)
  const nfdAffected = lettersOf(nfd)
  assert.ok(nfdAffected, 'Unicode text overhangs must expose affectedLetters')
  assert.deepEqual(
    nfdAffected.map(({ index, char }) => ({ index, char })),
    [{ index: 3, char: 'é' }],
  )
  assert.equal(nfdAffected[0].char, Array.from(decomposed.normalize())[3])
  assert.equal(nfdAffected[0].outside, nfd.outside[0])
  assert.deepEqual(
    lettersOf(nfd)?.map((letter) => letter.outside),
    nfd.outside,
  )
  assert.deepEqual(nfd.paths, fullMeasure(nfdLayer).paths)
  assert.deepEqual(nfdLayer, nfdBefore)
  assert.equal(nfdLayer.text, decomposed)

  // NFC and NFD spellings produce the same glyph geometry and the same index.
  const nfcLayer = caption(composed)
  const nfc = measure(nfcLayer, area, fonts)
  assert.equal(nfc.valid, false)
  assert.equal(nfc.paths.length, 4)
  assert.deepEqual(nfc.paths, nfd.paths)
  assert.deepEqual(nfc.outside, nfd.outside)
  const nfcAffected = lettersOf(nfc)
  assert.ok(nfcAffected)
  assert.deepEqual(
    nfcAffected.map(({ index, char }) => ({ index, char })),
    [{ index: 3, char: 'é' }],
  )
  assert.deepEqual(
    nfcAffected.map((letter) => letter.outside),
    nfc.outside,
  )

  // Cyrillic letters keep their positions around spaces as well.
  const cyrillicLayer = caption('A Б C')
  const cyrillicArea = chainringArea([circle({ x: 0, y: -88 }, 2.5)])
  const cyrillic = measure(cyrillicLayer, cyrillicArea, fonts)
  assert.equal(cyrillic.valid, false)
  assert.equal(cyrillic.paths.length, 3)
  assert.equal(cyrillic.outside.length, 1)
  const cyrillicAffected = lettersOf(cyrillic)
  assert.ok(cyrillicAffected)
  assert.deepEqual(
    cyrillicAffected.map(({ index, char }) => ({ index, char })),
    [{ index: 2, char: 'Б' }],
  )
  assert.equal(cyrillicAffected[0].outside, cyrillic.outside[0])
  assert.deepEqual(cyrillic.paths, fullMeasure(cyrillicLayer).paths)
})

test('non-text artwork overhangs do not report affected letters and keep full paths', () => {
  const area = chainringArea()
  const mark: Layer = {
    id: 'fixed-mark',
    type: 'svg',
    name: 'Fixed mark',
    color: '#FFFFFF',
    rotation: 0,
    x: 80,
    y: -95,
    scale: 1,
    paths: ['M-10 -1H10V1H-10Z'],
  }
  const before = clone(mark)
  const measured = measure(mark, area, fonts)
  assert.equal(measured.valid, false)
  assert.equal(measured.error, '')
  assert.equal(measured.outside.length, 1)
  assert.deepEqual(lettersOf(measured) ?? [], [])
  assert.deepEqual(measured.paths, fullMeasure(mark).paths)
  assert.deepEqual(mark, before)
})
