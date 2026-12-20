import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'opentype.js'
import { artworkSvg, openProject, serializeProject } from '../src/project/files.ts'
import { measure, type Fonts } from '../src/geometry/geometry.ts'
import type { Design } from '../src/store.ts'
import { engravingArea, exampleSurface, frame } from '../src/geometry/surface.ts'
import template from '../references/chainring/template.json' with { type: 'json' }

const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }
const photo = {
  name: 'reference.png',
  width: 1600,
  height: 1600,
  src: 'data:image/png;base64,' + readFileSync('tests/fixtures/blank.png', 'base64'),
}
const reference = {
  pixels: Object.values(template.calibration.holeCentersPx).map(([x, y]) => ({ x, y })),
  mm: template.calibration.nominalDiameterMm,
}
const caption = {
  type: 'text' as const,
  id: 'caption',
  text: 'Ride 56',
  color: '#73D7C6',
  font: 'Inter' as const,
  curved: true,
  direction: 'down' as const,
  radius: 64,
  spacing: 0.25,
  rotation: -9,
  x: 45,
  y: -78,
  size: 8,
}
const design: Design = {
  sector,
  surface: {
    photo,
    reference,
    clearance: 1,
    boundary: {
      kind: 'Rectangle',
      points: [
        { x: -48, y: -100 },
        { x: 48, y: -57 },
      ],
    },
    exclusions: [
      {
        kind: 'Circle',
        points: [
          { x: -35, y: -70 },
          { x: -30, y: -70 },
        ],
      },
    ],
  },
  layers: [
    caption,
    {
      type: 'drawing',
      id: 'pen',
      name: 'Freehand drawing',
      color: '#FFFFFF',
      rotation: 0,
      x: -26,
      y: -86,
      pen: 2,
      scale: 1,
      lines: [
        [
          { x: -4, y: -2 },
          { x: 4, y: 1 },
        ],
      ],
    },
    {
      type: 'svg',
      id: 'mark',
      name: 'mark.svg',
      color: '#FFFFFF',
      rotation: 11,
      x: 19,
      y: -65,
      scale: 0.6,
      sourceSvg: '<svg><path d="M0 0 H10" stroke="red" stroke-width="1"/></svg>',
      paths: ['M-15 -1.5H15V1.5H-15Z'],
    },
  ],
}

test('reopen a calibrated invalid draft, edit its caption and preserve the corrected output', () => {
  const face = readFileSync('node_modules/@fontsource/inter/files/inter-latin-600-normal.woff')
  const fonts = { Inter: [parse(Uint8Array.from(face).buffer)] } as Fonts
  function placed(d: Design) {
    const area = engravingArea(d.surface, d.sector)
    return d.layers.map((layer) => measure(layer, area, fonts))
  }
  const file = serializeProject(design)
  const { version, units } = JSON.parse(file)
  assert.equal(version, 3)
  assert.equal(units, 'mm')
  const reopened = openProject(file)
  assert.deepEqual(reopened, design)
  assert.deepEqual(frame(reopened.surface), frame(design.surface))
  const before = placed(reopened)
  assert.deepEqual(
    before.map((m) => m.valid),
    [false, true, true],
  )
  assert.deepEqual(
    before.map((m) => m.paths),
    placed(design).map((m) => m.paths),
  )
  assert.throws(() => artworkSvg(before, reopened.surface), /Invalid placement/)
  const text = reopened.layers[0]
  assert.equal(text.type, 'text')
  text.text = 'Ride 57'
  text.x = 0
  const corrected = artworkSvg(placed(reopened), reopened.surface)
  const next = openProject(serializeProject(reopened))
  assert.equal(artworkSvg(placed(next), next.surface), corrected)
})

test('an unscaled photo and an unmarked area survive an editable project round trip', () => {
  const draft = { sector, surface: { ...exampleSurface, photo, boundary: null }, layers: [] }
  const reopened = openProject(serializeProject(draft))
  assert.deepEqual(reopened, draft)
  assert.equal(frame(reopened.surface).scaled, false)
})

test('legacy chainring and outline-only projects keep working when resaved', () => {
  const old = openProject(
    JSON.stringify({ version: 1, template: 'pass-quest-56-v1', design: { sector, layers: [] } }),
  )
  assert.deepEqual(old.surface, exampleSurface)
  const v2 = {
    version: 2,
    template: 'photo',
    design: { ...design, layers: [{ ...design.layers[2], sourceSvg: undefined }] },
  }
  const restored = openProject(JSON.stringify(v2))
  assert.deepEqual(openProject(serializeProject(restored)), restored)
  assert.equal('sourceSvg' in restored.layers[0], false)
})

test('unsupported versions, ambiguous units and damaged project data are rejected', () => {
  const file = {
    version: 3,
    units: 'mm',
    template: 'pass-quest-56-v1',
    design: { sector, surface: exampleSurface, layers: [caption] },
  }
  for (const patch of [
    { version: 4 },
    { units: undefined },
    { units: 'px' },
    { template: 'photo' },
    { design: { ...file.design, surface: undefined } },
    { design: { ...file.design, layers: [caption, caption] } },
    {
      design: {
        ...file.design,
        surface: {
          ...exampleSurface,
          reference: {
            mm: 12,
            pixels: [
              { x: 0, y: 0 },
              { x: 0, y: 0 },
            ],
          },
        },
      },
    },
  ])
    assert.throws(() => openProject(JSON.stringify({ ...file, ...patch })))
})
