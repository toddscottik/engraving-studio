import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'opentype.js'
import paper from 'paper'
import {
  bendBy,
  measure,
  outlineRun,
  polar,
  sectorPath,
  toItem,
  toPhoto,
  type Caption,
} from '../src/geometry/geometry.ts'
import { openProject, artworkSvg } from '../src/project/files.ts'
import template from '../references/chainring/template.json' with { type: 'json' }

function loadFace(family: string, weight = 600) {
  return ['latin', 'cyrillic'].map((subset) => {
    const font = readFileSync(
      `node_modules/@fontsource/${family}/files/${family}-${subset}-${weight}-normal.woff`,
    )
    return parse(Uint8Array.from(font).buffer)
  })
}
const fonts = {
  Inter: loadFace('inter'),
  Caveat: loadFace('caveat'),
  Oswald: loadFace('oswald'),
  'Roboto Slab': loadFace('roboto-slab'),
  'Playfair Display': loadFace('playfair-display', 400),
  'Russo One': loadFace('russo-one', 400),
  Pacifico: loadFace('pacifico', 400),
  'Roboto Mono': loadFace('roboto-mono', 400),
}
const sector = sectorPath({ inner: 70, outer: 100, angle: 0, sweep: 120 })
const caption: Caption = {
  id: 'a',
  type: 'text',
  text: 'O',
  x: 0,
  y: -85,
  curved: true,
  direction: 'up',
  font: 'Inter',
  spacing: 0,
  size: 10,
  radius: 85,
  rotation: 0,
  color: '#ffffff',
}

test('photo origin and hole centers round-trip in physical units', () => {
  const c = template.calibration
  assert.deepEqual(toItem(c.fittedCenterPx, c), { x: 0, y: 0 })
  const a = toItem(c.holeCentersPx.upperLeft, c)
  const b = toItem(c.holeCentersPx.upperRight, c)
  assert.ok(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - 63) < 0.05)
  assert.deepEqual(toPhoto(a, c), c.holeCentersPx.upperLeft)
  assert.deepEqual(polar(85, 0), { x: 0, y: -85 })
})

test('crossing a sector highlights only the ink outside and keeps the counter open', () => {
  assert.ok(measure(caption, sector, fonts).valid)
  const crossing = measure({ ...caption, y: -68 }, sector, fonts)
  assert.equal(crossing.valid, false)
  const outside = new paper.CompoundPath(crossing.outside[0])
  assert.ok(outside.bounds.top >= -70.001)
  assert.ok(outside.bounds.height > 1)
  const lower = sectorPath({ inner: 70, outer: 100, angle: 180, sweep: 120 })
  const excluded = measure(caption, lower, fonts)
  const whole = new paper.CompoundPath(excluded.outside[0])
  assert.ok(!whole.contains(whole.bounds.center))
  assert.ok(measure({ ...caption, curved: false, y: 85, rotation: 30 }, lower, fonts).valid)
})

test('freehand width and circular exclusions affect fit', () => {
  const line = {
    id: 'b',
    type: 'drawing' as const,
    lines: [
      [
        { x: -4, y: 0 },
        { x: 4, y: 0 },
      ],
    ],
    name: 'Line',
    x: 0,
    y: -71,
    rotation: 0,
    pen: 1,
    scale: 1,
    color: '#ffffff',
  }
  assert.ok(measure(line, sector, fonts).valid)
  assert.ok(!measure({ ...line, pen: 4 }, sector, fonts).valid)
  const hole = new paper.Path.Circle(new paper.Point(0, -71), 0.3)
  const cutout = sector.subtract(hole)
  assert.ok(!measure(line, cutout, fonts).valid)
})

test('all bundled fonts produce distinct Latin and Cyrillic outlines', () => {
  const paths = Object.keys(fonts).map((name) => {
    const result = measure({ ...caption, font: name as Caption['font'], text: 'Ride Вело' }, sector, fonts)
    assert.ok(result.valid, name)
    return result.paths.join('')
  })
  assert.equal(new Set(paths).size, paths.length)
})

test('a saved custom caption exports the same paths without the source font', () => {
  const text = 'Road 56'
  const glyphs = outlineRun(text, loadFace('inter', 400))
  const layer: Caption = {
    ...caption,
    text,
    spacing: 0.5,
    direction: 'down',
    y: -82,
    font: { id: 'a'.repeat(64), name: 'Custom regular', glyphs },
  }
  const file = {
    version: 1,
    template: 'pass-quest-56-v1',
    design: {
      sector: { inner: 70, outer: 100, angle: 0, sweep: 120 },
      layers: [layer],
    },
  }
  const [restored] = openProject(JSON.stringify(file)).layers
  const original = measure(layer, sector, fonts)
  const reopened = measure(restored, sector, fonts)
  assert.equal(artworkSvg([reopened]), artworkSvg([original]))
  assert.ok(reopened.baseline)
  assert.equal(reopened.paths.length, 6)
  glyphs.pop()
  assert.throws(() => openProject(JSON.stringify(file)), /Invalid lettering/)
})

test('bending in either direction keeps the central glyph upright and the anchor fixed', () => {
  const text: Caption = { ...caption, text: 'HHHHH', curved: false }
  const up = measure({ ...text, ...bendBy(text, 100) }, sector, fonts)
  const down = measure({ ...text, ...bendBy(text, -100) }, sector, fonts)
  const y = (path: string) => new paper.CompoundPath(path).bounds.center.y
  assert.equal(up.paths[2], down.paths[2])
  assert.ok(y(up.paths[0]) > y(up.paths[2]))
  assert.ok(y(down.paths[0]) < y(down.paths[2]))
  const plain = measure(text, sector, fonts)
  const spaced = measure({ ...text, spacing: 1.5 }, sector, fonts)
  assert.ok(Math.abs(spaced.bounds!.width - plain.bounds!.width - 6) < 0.001)
})
