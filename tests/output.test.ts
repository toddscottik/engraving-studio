import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'opentype.js'
import paper from 'paper'
import { measure, type Artwork, type Caption, type Fonts } from '../src/geometry/geometry.ts'
import { artworkSvg, outputLayout } from '../src/export/output.ts'
import { engravingArea, exampleSurface, type Surface } from '../src/geometry/surface.ts'

const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }
const mark: Artwork = {
  id: 'mark',
  type: 'svg',
  name: 'original.svg',
  scale: 0.6,
  paths: ['M-15 -2.5H15V2.5H-15Z'],
  sourceSvg: '<svg><rect width="30" height="5"/></svg>',
  color: '#F58F74',
  x: 12,
  y: -85,
  rotation: 0,
}
const fonts = {} as Fonts
const surface: Surface = {
  photo: { name: 'source.png', width: 1200, height: 800, src: 'data:image/png;base64,AA==' },
  boundary: {
    kind: 'Rectangle',
    points: [
      { x: -45, y: -25 },
      { x: 45, y: 25 },
    ],
  },
  exclusions: [],
  clearance: 0,
}

// Read the page and the path independently of the editor's frame calculations.
function printedMark(svg: string) {
  const width = Number(svg.match(/width="([^"]+)mm"/)![1])
  const height = Number(svg.match(/height="([^"]+)mm"/)![1])
  const [left, top, w, h] = svg
    .match(/viewBox="([^"]+)"/)![1]
    .split(' ')
    .map(Number)
  const path = new paper.CompoundPath(svg.match(/<path d="([^"]+)"/)![1])
  assert.equal(width, w)
  assert.equal(height, h)
  return {
    page: [width, height],
    size: [path.bounds.width, path.bounds.height],
    fromTopLeft: [path.bounds.center.x - left, path.bounds.center.y - top],
  }
}

test('chainring page preserves the off-center mark relative to the photographed origin', () => {
  const placed = measure(mark, engravingArea(exampleSurface, sector), fonts)
  const svg = artworkSvg([placed], exampleSurface)
  assert.deepEqual(printedMark(svg), {
    page: [304.64, 304.64],
    size: [18, 3],
    fromTopLeft: [164.32, 68.82416],
  })
  assert.match(svg, /Fitted circle center at \(152.32, 153.82416\) mm/)
  assert.doesNotMatch(svg, /sourceSvg|original.svg|<rect|F58F74/)
})

test('rectangular photos use either the image center or the fitted circle center', () => {
  const centered = {
    mm: 100,
    pixels: [
      { x: 100, y: 400 },
      { x: 1100, y: 400 },
    ],
  }
  const offset = {
    mm: 40,
    pixels: [
      { x: 300, y: 300 },
      { x: 500, y: 100 },
      { x: 700, y: 300 },
      { x: 500, y: 500 },
    ],
  }
  for (const [reference, expected] of [
    [centered, [72, 30]],
    [offset, [62, 20]],
  ] as const) {
    const template = { ...surface, reference }
    const placed = measure({ ...mark, y: -10 }, engravingArea(template, sector), fonts)
    const svg = artworkSvg([placed], template)
    assert.deepEqual(printedMark(svg), { page: [120, 80], size: [18, 3], fromTopLeft: expected })
    assert.ok(svg.includes(reference === centered ? 'Photo center' : 'Fitted circle center'))
  }
})

test('curved lettering and rotated ink use exactly the checked paths and combined bounds', () => {
  const font = parse(
    Uint8Array.from(readFileSync('node_modules/@fontsource/inter/files/inter-latin-600-normal.woff')).buffer,
  )
  const caption: Caption = {
    id: 'caption',
    type: 'text',
    text: 'RO',
    font: 'Inter',
    size: 7,
    spacing: 1,
    x: -10,
    y: -84,
    rotation: -8,
    color: '#73D7C6',
    curved: true,
    direction: 'up',
    radius: 85,
  }
  const area = engravingArea(exampleSurface, sector)
  const layers = [
    measure(caption, area, { Inter: [font] } as Fonts),
    measure({ ...mark, rotation: 30 }, area, fonts),
  ]
  const layout = outputLayout(layers, exampleSurface)
  assert.ok(layout.bounds)
  assert.equal(layout.bounds.left, layers[0].bounds!.left)
  assert.equal(layout.bounds.right, layers[1].bounds!.right)
  const svg = artworkSvg(layers)
  assert.deepEqual(
    Array.from(svg.matchAll(/<path d="([^"]+)"\/>/g), (match) => match[1]),
    layers.flatMap((layer) => layer.paths),
  )
  assert.match(svg, /fill="black" stroke="none"/)
  assert.doesNotMatch(
    svg,
    /<(?:text|image|use|defs|mask|filter|circle|rect|line|style)\b|font|transform|73D7C6/,
  )
})

test('a single excluded layer blocks export until corrected, even with other valid artwork', () => {
  const template: Surface = {
    ...surface,
    reference: {
      mm: 100,
      pixels: [
        { x: 100, y: 400 },
        { x: 1100, y: 400 },
      ],
    },
    exclusions: [
      {
        kind: 'Circle',
        points: [
          { x: 0, y: 0 },
          { x: 3, y: 0 },
        ],
      },
    ],
  }
  const area = engravingArea(template, sector)
  const good = measure({ ...mark, y: -10 }, area, fonts)
  const bad = measure({ ...mark, id: 'other', x: 0, y: 0 }, area, fonts)
  assert.throws(() => artworkSvg([], template), /Add artwork/)
  assert.throws(() => artworkSvg([good], surface), /scale/)
  assert.throws(() => artworkSvg([good], { ...template, boundary: null }), /engraving area/)
  assert.throws(() => artworkSvg([good, bad], template), /Invalid placement/)
  const corrected = measure({ ...bad.layer, y: 10 }, area, fonts)
  assert.equal(artworkSvg([good, corrected], template).match(/<path /g)?.length, 2)
})
