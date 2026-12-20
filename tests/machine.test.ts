import assert from 'node:assert/strict'
import { test } from 'node:test'
import { artworkSvg, openProject, serializeProject } from '../src/project/files.ts'
import { measure, type Artwork, type Fonts } from '../src/geometry/geometry.ts'
import { canJoin, checkField, dragField, moveToSetup } from '../src/editor/machine/machine.ts'
import { engravingArea, exampleSurface } from '../src/geometry/surface.ts'

const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }
const area = engravingArea(exampleSurface, sector)
const field = { x: 12, y: -85, width: 18, height: 3 }
const mark: Artwork = {
  id: 'mark',
  name: 'Mark',
  color: '#ffffff',
  type: 'svg',
  rotation: 0,
  x: 12,
  y: -85,
  scale: 0.6,
  paths: ['M-15 -2.5H15V2.5H-15Z'],
}
const place = (options: Partial<Artwork> = {}) => measure({ ...mark, ...options }, area, {} as Fonts)

const portable = { mode: 'perLayer' as const, x: 0, y: 0, width: 40, height: 40 }

test('one setup for an exact 40 mm span, then one extra for a distant layer with no changes to SVG paths', () => {
  const left = place({ id: 'left', x: -11 })
  const right = place({ id: 'right', x: 11 })
  const far = place({ id: 'far', x: 50, y: -72 })
  const pair = checkField(portable, [right, left], true).setups!
  assert.equal(pair.length, 1)
  assert.equal(pair[0].bounds.width, 40)
  assert.equal(pair[0].bounds.center.x, 0)
  assert.equal(checkField({ ...portable, width: 39.99 }, [right, left], true).setups?.length, 2)
  const setups = checkField(portable, [right, far, left], true).setups!
  assert.equal(setups.length, 2)
  assert.equal(artworkSvg(setups[0].layers), artworkSvg([right, left]))
  assert.equal(artworkSvg(setups[1].layers), artworkSvg([far]))
  assert.equal(canJoin(portable, setups[0], setups[1].layers[0].bounds), false)
})

test('an alternative pairing saves a setup when the first two nearby marks would strand two others', () => {
  const marks = [0, 20, -15, 40].map((y, x) =>
    place({
      id: String(x),
      x,
      y,
      scale: 1,
      paths: ['M-5 -5H5V5H-5Z'],
    }),
  )
  const result = checkField(portable, marks, true)
  assert.deepEqual(
    result.setups?.map((s) => s.layers.map((m) => m.layer.id)),
    [
      ['0', '2'],
      ['1', '3'],
    ],
  )
  assert.ok(result.setups?.every((s) => s.fits && s.bounds.height <= 40))
})

test('manual groups survive reopening, support split and merge, and flag changes that break the combined fit', () => {
  const a = { ...mark, id: 'a', x: -10 }
  const b = { ...mark, id: 'b', x: 10 }
  const marks = [place(a), place(b)]
  const auto = checkField(portable, marks, true).setups!
  const groups = moveToSetup(auto, 'a', 1)
  const file = serializeProject({
    surface: exampleSurface,
    sector,
    layers: [a, b],
    markingField: { ...portable, groups },
  })
  const saved = openProject(file).markingField!
  const split = checkField(saved, marks, true).setups!
  assert.deepEqual(
    split.map((s) => s.layers[0].layer.id),
    ['b', 'a'],
  )
  const merged = { ...saved, groups: moveToSetup(split, 'a', 0) }
  assert.equal(checkField(merged, marks, true).setups?.length, 1)
  const moved = [marks[0], place({ ...b, x: 14 })]
  const broken = checkField(merged, moved, true)
  assert.equal(broken.fit, 'outside')
  assert.equal(broken.setups?.[0].fits, false)
  const tooWide = checkField(merged, [marks[0], place({ ...b, scale: 2 })], true)
  assert.equal(tooWide.setups?.[0].fits, false)
  assert.equal(tooWide.setups?.[0].layers.length, 2)
  const missing = checkField(
    merged,
    [marks[0], { ...marks[1], bounds: undefined, error: 'Empty caption' }],
    true,
  )
  assert.equal(missing.fit, 'unknown')
  assert.deepEqual(missing.setups?.[0].missing, ['b'])
  assert.equal(checkField(portable, moved, true).setups?.length, 2)
  assert.equal(checkField(saved, [marks[0]], true).setups?.length, 1)
  assert.throws(() =>
    serializeProject({
      surface: exampleSurface,
      sector,
      layers: [a, b],
      markingField: { ...portable, groups: [['a'], ['a', 'b']] },
    }),
  )
})

test('opposite 30 x 10 mm engravings fit a 40 x 40 mm field in separate setups', () => {
  const ring = engravingArea(exampleSurface, { ...sector, sweep: 360 })
  const layers = [-85, 85].map((y) =>
    measure(
      {
        ...mark,
        id: String(y),
        x: 0,
        y,
        scale: 1,
        paths: ['M-15 -5H15V5H-15Z'],
      },
      ring,
      {} as Fonts,
    ),
  )
  assert.ok(layers.every((m) => m.valid))
  const result = checkField(portable, layers, true)
  assert.equal(result.fit, 'inside')
  assert.equal(result.separate, true)
  assert.equal(result.oversized?.size, 0)
  assert.equal(checkField({ ...portable, mode: 'fixed' }, layers, true).fit, 'outside')
  assert.equal(checkField(portable, [layers[0]], true).separate, false)
  const one = artworkSvg([layers[0]])
  assert.ok(one.includes(layers[0].paths[0]))
  assert.ok(!one.includes(layers[1].paths[0]))
})

test('no splitting disconnected paths, drawing strokes or a rotated engraving into smaller passes', () => {
  const good = place({ id: 'fits', x: 0, y: -85, paths: ['M-20 -2H20V2H-20Z'], scale: 1 })
  const multi = place({ id: 'multi', x: 0, paths: ['M-22 0h3v3h-3Z', 'M19 0h3v3h-3Z'], scale: 1 })
  const ink = measure(
    {
      id: 'ink',
      name: 'Ink',
      type: 'drawing',
      pen: 2,
      scale: 1,
      rotation: 0,
      x: 0,
      y: -85,
      color: '#ffffff',
      lines: [
        [
          { x: -21, y: 0 },
          { x: -18, y: 0 },
        ],
        [
          { x: 18, y: 0 },
          { x: 21, y: 0 },
        ],
      ],
    },
    area,
    {} as Fonts,
  )
  const rotated = place({ id: 'rotated', scale: 1, rotation: 45, paths: ['M-15 -15H15V15H-15Z'] })
  const result = checkField(portable, [good, multi, ink, rotated], true)
  assert.equal(result.fit, 'outside')
  assert.deepEqual(result.oversized, new Set(['multi', 'ink', 'rotated']))
  assert.equal(checkField(portable, [good], true).fit, 'inside')
  assert.equal(checkField(portable, [], true).fit, 'unknown')
  assert.equal(checkField(portable, [good], false).fit, 'unknown')
})

test('resizing a movable field keeps the fixed coordinates and saves the mode', () => {
  const resized = dragField(portable, 'nw', { x: 3, y: 5 }, { x: 1, y: 4 })
  assert.deepEqual(resized, { ...portable, width: 44, height: 42 })
  const file = serializeProject({ surface: exampleSurface, sector, layers: [mark], markingField: resized })
  assert.deepEqual(openProject(file).markingField, resized)
})

test('field fit includes exact edges, all layers, rotation and the full visible stroke', () => {
  const valid = place()
  assert.ok(valid.valid)
  assert.equal(checkField(field, [valid], true).fit, 'inside')
  const rotated = checkField(field, [place({ rotation: 10 })], true)
  assert.equal(rotated.fit, 'outside')
  assert.equal(rotated.exceeds, true)
  const moved = checkField(field, [valid, place({ x: 12.01 })], true)
  assert.equal(moved.fit, 'outside')
  const offCenter = checkField({ ...field, x: 11 }, [valid], true)
  assert.equal(offCenter.fit, 'outside')
  assert.equal(offCenter.exceeds, false)
  const ink = measure(
    {
      id: 'ink',
      name: 'Ink',
      type: 'drawing',
      pen: 4,
      scale: 1,
      rotation: 0,
      x: 12,
      y: -85,
      color: '#ffffff',
      lines: [
        [
          { x: -3, y: 0 },
          { x: 3, y: 0 },
        ],
      ],
    },
    area,
    {} as Fonts,
  )
  assert.ok(ink.valid)
  assert.equal(checkField(field, [ink], true).fit, 'outside')
})

test('machine reach does not change item eligibility or the exported artwork', () => {
  const placed = place()
  const original = artworkSvg([placed])
  assert.equal(checkField({ ...field, width: 16 }, [placed], true).fit, 'outside')
  assert.equal(checkField(undefined, [placed], true).fit, 'unknown')
  assert.equal(checkField(field, [], true).fit, 'unknown')
  assert.equal(checkField(field, [placed], false).fit, 'unknown')
  assert.equal(artworkSvg([placed]), original)
  const invalid = place({ y: -68 })
  assert.equal(checkField({ ...field, y: -68 }, [invalid], true).fit, 'inside')
  assert.throws(() => artworkSvg([invalid]), /Invalid placement/)
})

test('draw a field in reverse, drag a corner and move while preserving the dimensions', () => {
  const from = { x: 21, y: -83.5 },
    to = { x: 3, y: -86.5 }
  assert.deepEqual(dragField(undefined, 'move', from, to), field)
  assert.equal(dragField(undefined, 'move', from, from), undefined)
  const resized = dragField(field, 'se', from, { x: 31, y: -81.5 })
  assert.deepEqual(resized, { x: 17, y: -84, width: 28, height: 5 })
  assert.deepEqual(dragField(resized, 'move', from, to), { x: -1, y: -87, width: 28, height: 5 })
})

test('projects preserve an optional field, reject invalid sizes and support files without it', () => {
  const design = { surface: exampleSurface, sector, layers: [mark] }
  const file = serializeProject({ ...design, markingField: field })
  assert.deepEqual(openProject(file).markingField, field)
  assert.equal(openProject(serializeProject(design)).markingField, undefined)
  const damaged = JSON.parse(file)
  damaged.design.markingField.width = 0
  assert.throws(() => openProject(JSON.stringify(damaged)))
})
