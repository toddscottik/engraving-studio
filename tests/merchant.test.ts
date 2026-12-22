import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'opentype.js'
import {
  createMerchantDraft,
  draftLayers,
  lockedLayerPermissions,
  type MerchantDraft,
  type StartingLayer,
} from '../src/merchant/draft.ts'
import {
  MerchantDraftError,
  openMerchantDraft,
  parseMerchantDraft,
  serializeMerchantDraft,
} from '../src/project/merchant.ts'
import { serializeProject } from '../src/project/files.ts'
import { engravingArea, exampleSurface, frame, type Shape } from '../src/geometry/surface.ts'
import { measure, toItem, type Fonts } from '../src/geometry/geometry.ts'
import template from '../references/chainring/template.json' with { type: 'json' }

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
const holes = Object.values(template.calibration.holeCentersPx).map((pixel) =>
  toItem(pixel, template.calibration),
)
const circle = (center: { x: number; y: number }, radius: number): Shape => ({
  kind: 'Circle',
  points: [center, { x: center.x + radius, y: center.y }],
})

const caption: StartingLayer = {
  layer: {
    id: 'caption',
    type: 'text',
    text: 'ALPINE CLUB',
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
  },
  permissions: { move: true, rotate: true, resize: false, bend: true },
  caption: { required: true, maxLength: 18, fonts: ['Inter', 'Oswald', 'Roboto Slab'] },
}

const sampleDraft: MerchantDraft = {
  kind: 'merchant-draft',
  version: 1,
  units: 'mm',
  variant: { id: 'pass-quest-56t-aero', name: 'PASS QUEST 56T four-bolt AERO' },
  face: { id: 'pictured-front', name: 'Pictured face' },
  surface: {
    photo,
    reference,
    exclusions: [circle(holes[0], 5.12), circle(holes[1], 5.12)],
    clearance: 0.5,
  },
  sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
  markingField: { x: 0, y: -85, width: 60, height: 40, mode: 'fixed' },
  startingLayers: [caption],
  fixedArt: [
    {
      id: 'fixed-mark',
      type: 'svg',
      name: 'Merchant mark',
      color: '#FFFFFF',
      rotation: 0,
      x: 0,
      y: -95,
      scale: 1,
      paths: ['M-10 -1H10V1H-10Z'],
      sourceSvg: '<svg><path d="M-10 -1H10V1H-10Z"/></svg>',
    },
  ],
  finishes: [
    { id: 'satin', name: 'Satin silver', color: '#A9B4C0' },
    { id: 'black', name: 'Black oxide', color: '#111111' },
  ],
  provenance: {
    boltCircleDiameter: {
      basis: 'published-specification',
      source: 'PASS QUEST 56T 110 BCD product listing',
      note: 'Nominal 110 mm bolt-circle diameter',
    },
    imageScale: {
      basis: 'photo-estimate',
      note: 'Circle fit to the four photographed hole centers, about 0.1904 mm/px',
    },
    allowedRegion: {
      basis: 'user-chosen',
      note: 'Merchant-selected ring sector 70–100 mm from −60° to +60°',
    },
    captionBaselineRadius: { basis: 'user-chosen', note: '85 mm baseline radius' },
    clearance: { basis: 'user-chosen', note: '0.5 mm edge clearance' },
  },
}

test('merchant draft round-trips the 110 mm chainring preset and its settings', () => {
  const serialized = serializeMerchantDraft(sampleDraft)
  const envelope = JSON.parse(serialized)
  assert.equal(envelope.kind, 'merchant-draft')
  assert.equal(envelope.version, 1)
  assert.equal(envelope.units, 'mm')

  const reopened = openMerchantDraft(serialized)
  assert.deepEqual(reopened, sampleDraft)
  assert.deepEqual(reopened.variant, sampleDraft.variant)
  assert.deepEqual(reopened.face, sampleDraft.face)
  assert.deepEqual(reopened.surface.exclusions, sampleDraft.surface.exclusions)
  assert.equal(reopened.surface.exclusions.length, 2)
  assert.equal(reopened.surface.clearance, 0.5)
  assert.deepEqual(reopened.sector, { inner: 70, outer: 100, angle: 0, sweep: 120 })
  assert.deepEqual(reopened.markingField, sampleDraft.markingField)
  assert.deepEqual(reopened.startingLayers, sampleDraft.startingLayers)
  assert.deepEqual(reopened.fixedArt, sampleDraft.fixedArt)
  assert.deepEqual(reopened.finishes, sampleDraft.finishes)
  assert.deepEqual(reopened.provenance, sampleDraft.provenance)

  const view = frame(reopened.surface)
  assert.equal(view.scaled, true)
  assert.equal(view.diameter, 110)
  assert.ok(Math.abs(view.calibration.estimatedMmPerPixel - template.calibration.estimatedMmPerPixel) < 0.001)

  const reopenedCaption = reopened.startingLayers[0]
  assert.equal(reopenedCaption.layer.type, 'text')
  assert.equal(reopenedCaption.layer.radius, 85)
  assert.equal(reopenedCaption.layer.curved, true)
  assert.deepEqual(reopenedCaption.permissions, {
    move: true,
    rotate: true,
    resize: false,
    bend: true,
  })
  assert.deepEqual(reopenedCaption.caption, {
    required: true,
    maxLength: 18,
    fonts: ['Inter', 'Oswald', 'Roboto Slab'],
  })

  // Existing personal geometry checks consume the reopened merchant geometry.
  const face = readFileSync('node_modules/@fontsource/inter/files/inter-latin-600-normal.woff')
  const fonts = { Inter: [parse(Uint8Array.from(face).buffer)] } as Fonts
  const area = engravingArea(reopened.surface, reopened.sector!)
  const placed = measure(reopenedCaption.layer, area, fonts)
  assert.ok(placed.valid, placed.error || 'caption crosses the allowed area')
  assert.equal(placed.valid, true)
})

test('incomplete drafts save offline, reopen, and default layer permissions to locked', () => {
  const empty = createMerchantDraft()
  assert.deepEqual(empty.startingLayers, [])
  assert.deepEqual(empty.fixedArt, [])
  assert.deepEqual(empty.finishes, [])
  assert.deepEqual(empty.surface, { exclusions: [], clearance: 0 })
  assert.equal(empty.sector, undefined)
  assert.equal(empty.markingField, undefined)
  assert.deepEqual(openMerchantDraft(serializeMerchantDraft(empty)), empty)
  assert.deepEqual(
    openMerchantDraft(JSON.stringify({ kind: 'merchant-draft', version: 1, units: 'mm' })),
    empty,
  )
  assert.deepEqual(parseMerchantDraft({ kind: 'merchant-draft', version: 1, units: 'mm' }), empty)

  const partial = {
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    variant: { id: 'pass-quest-56t', name: 'PASS QUEST 56T' },
    surface: { photo, boundary: null },
    startingLayers: [
      {
        layer: caption.layer,
        permissions: { rotate: true },
        caption: { required: true },
      },
    ],
  }
  const reopened = openMerchantDraft(JSON.stringify(partial))
  assert.deepEqual(reopened.variant, { id: 'pass-quest-56t', name: 'PASS QUEST 56T' })
  assert.deepEqual(reopened.face, { id: '', name: '' })
  assert.equal(frame(reopened.surface).scaled, false)
  assert.deepEqual(reopened.surface.exclusions, [])
  assert.equal(reopened.surface.clearance, 0)
  assert.equal(reopened.sector, undefined)
  assert.equal(reopened.markingField, undefined)
  assert.deepEqual(reopened.finishes, [])
  assert.deepEqual(reopened.provenance, {})
  assert.deepEqual(reopened.startingLayers[0].permissions, {
    move: false,
    rotate: true,
    resize: false,
    bend: false,
  })
  assert.deepEqual(reopened.startingLayers[0].caption, {
    required: true,
    maxLength: 128,
    fonts: [],
  })
  assert.deepEqual(openMerchantDraft(serializeMerchantDraft(reopened)), reopened)

  const locked = parseMerchantDraft({
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    startingLayers: [{ layer: caption.layer }],
  })
  assert.deepEqual(locked.startingLayers[0].permissions, lockedLayerPermissions)

  const withoutField = { ...sampleDraft }
  delete withoutField.markingField
  assert.equal(openMerchantDraft(serializeMerchantDraft(withoutField)).markingField, undefined)

  // Partial authoring rows survive an offline draft so input is not discarded.
  const partialAuthoring = openMerchantDraft(
    JSON.stringify({
      kind: 'merchant-draft',
      version: 1,
      units: 'mm',
      finishes: [{ id: '', name: 'Unfinished finish', color: '#A9' }],
      unnamedProvenance: [{ basis: 'photo-estimate', source: 'Fit notes', note: 'Check later' }],
    }),
  )
  assert.deepEqual(partialAuthoring.finishes, [{ id: '', name: 'Unfinished finish', color: '#A9' }])
  assert.deepEqual(partialAuthoring.unnamedProvenance, [
    { basis: 'photo-estimate', source: 'Fit notes', note: 'Check later' },
  ])
  assert.deepEqual(openMerchantDraft(serializeMerchantDraft(partialAuthoring)), partialAuthoring)

  // An explicit layerOrder interleaves fixed and starting layers; older files
  // without one keep the fixed-then-starting compatibility order.
  const ordered = parseMerchantDraft({
    kind: 'merchant-draft',
    version: 1,
    units: 'mm',
    fixedArt: sampleDraft.fixedArt,
    startingLayers: sampleDraft.startingLayers,
    layerOrder: ['caption', 'fixed-mark'],
  })
  assert.deepEqual(
    draftLayers(ordered).map((layer) => layer.id),
    ['caption', 'fixed-mark'],
  )
  assert.deepEqual(
    draftLayers(sampleDraft).map((layer) => layer.id),
    ['fixed-mark', 'caption'],
  )
})

test('malformed, unsafe and ambiguous merchant files are rejected', () => {
  for (const text of ['', '{', '[]', 'null', '"draft"'])
    assert.throws(() => openMerchantDraft(text), MerchantDraftError)

  const good = JSON.parse(serializeMerchantDraft(sampleDraft))
  const personal = serializeProject({ surface: exampleSurface, sector: sampleDraft.sector!, layers: [] })
  const line = {
    id: 'line',
    type: 'drawing',
    name: 'Line',
    color: '#FFFFFF',
    rotation: 0,
    x: 0,
    y: -85,
    scale: 1,
    pen: 1,
    lines: [[{ x: 0, y: 0 }]],
  }
  const cases: [string, unknown][] = [
    ['wrong kind', { ...good, kind: 'project' }],
    ['future version', { ...good, version: 2 }],
    ['older version', { ...good, version: 0 }],
    ['missing version', { ...good, version: undefined }],
    ['wrong units', { ...good, units: 'px' }],
    ['unknown top-level field', { ...good, extra: true }],
    ['personal project file', JSON.parse(personal)],
    ['negative clearance', { ...good, surface: { ...good.surface, clearance: -1 } }],
    [
      'sector combined with an explicit boundary',
      {
        ...good,
        surface: {
          ...good.surface,
          boundary: {
            kind: 'Rectangle',
            points: [
              { x: -30, y: -100 },
              { x: 30, y: -70 },
            ],
          },
        },
      },
    ],
    ['sector combined with an unmarked boundary', { ...good, surface: { ...good.surface, boundary: null } }],
    ['layer order missing a layer', { ...good, layerOrder: ['caption'] }],
    ['layer order with a duplicate', { ...good, layerOrder: ['caption', 'caption'] }],
    ['layer order with an unknown layer', { ...good, layerOrder: ['caption', 'unknown'] }],
    [
      'invalid calibration points',
      {
        ...good,
        surface: {
          ...good.surface,
          reference: {
            pixels: [
              { x: 0, y: 0 },
              { x: 0, y: 0 },
            ],
            mm: 110,
          },
        },
      },
    ],
    [
      'invalid shape',
      {
        ...good,
        surface: {
          ...good.surface,
          exclusions: [
            {
              kind: 'Polygon',
              points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
              ],
            },
          ],
        },
      },
    ],
    [
      'duplicate layer ids across fixed and starting art',
      { ...good, fixedArt: [{ ...good.fixedArt[0], id: 'caption' }] },
    ],
    [
      'unsafe fixed art path',
      { ...good, fixedArt: [{ ...good.fixedArt[0], paths: ['<svg onload=alert(1)>'] }] },
    ],
    [
      'caption longer than the personal limit',
      {
        ...good,
        startingLayers: [
          {
            ...good.startingLayers[0],
            layer: { ...good.startingLayers[0].layer, text: 'A'.repeat(129) },
          },
        ],
      },
    ],
    [
      'non-bundled caption font',
      {
        ...good,
        startingLayers: [
          {
            ...good.startingLayers[0],
            caption: { ...good.startingLayers[0].caption, fonts: ['Comic Sans'] },
          },
        ],
      },
    ],
    [
      'invalid caption length',
      {
        ...good,
        startingLayers: [
          {
            ...good.startingLayers[0],
            caption: { ...good.startingLayers[0].caption, maxLength: 0 },
          },
        ],
      },
    ],
    [
      'duplicate caption font choices',
      {
        ...good,
        startingLayers: [
          {
            ...good.startingLayers[0],
            caption: { ...good.startingLayers[0].caption, fonts: ['Inter', 'Inter'] },
          },
        ],
      },
    ],
    [
      'caption rules on a drawing',
      {
        ...good,
        startingLayers: [
          {
            layer: line,
            caption: { required: true, maxLength: 10, fonts: ['Inter'] },
          },
        ],
      },
    ],
    [
      'bad permission value',
      {
        ...good,
        startingLayers: [
          {
            ...good.startingLayers[0],
            permissions: { ...good.startingLayers[0].permissions, move: 'yes' },
          },
        ],
      },
    ],
    [
      'duplicate finish ids',
      { ...good, finishes: [good.finishes[0], { ...good.finishes[0], name: 'Another finish' }] },
    ],
    ['unknown provenance basis', { ...good, provenance: { boltCircleDiameter: { basis: 'guess' } } }],
  ]
  for (const [label, value] of cases)
    assert.throws(() => openMerchantDraft(JSON.stringify(value)), MerchantDraftError, label)

  assert.throws(() => openMerchantDraft(JSON.stringify({ ...good, version: 2 })), /needs a newer version/)
  assert.throws(
    () =>
      serializeMerchantDraft({
        ...sampleDraft,
        finishes: [sampleDraft.finishes[0], { ...sampleDraft.finishes[0], name: 'Duplicate' }],
      }),
    /Finish option IDs must be unique/,
  )
  assert.throws(() => parseMerchantDraft(undefined), MerchantDraftError)
  assert.throws(
    () =>
      openMerchantDraft(serializeMerchantDraft(sampleDraft).replace('"boltCircleDiameter":', '"__proto__":')),
    MerchantDraftError,
  )
})
