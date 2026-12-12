import assert from 'node:assert/strict'
import { test } from 'node:test'
import paper from 'paper'
import { artworkSvg, openProject } from '../src/files.ts'
import { measure, toPhoto, type Artwork, type Fonts } from '../src/geometry.ts'
import { calibrate, engravingArea, exampleSurface, frame, reproject, type Surface } from '../src/surface.ts'
import template from '../references/chainring/template.json' with { type: 'json' }

const sector = { inner: 70, outer: 100, angle: 0, sweep: 120 }
const photo = { src:'data:image/png;base64,AA==', width:1600, height:1600, name:'Test' }
const pixels = Object.values(template.calibration.holeCentersPx).map(([x,y]) => ({x,y}))
const draft: Surface = { ...exampleSurface, photo, boundary: { kind:'Rectangle', points:[{x:-90,y:-100},{x:90,y:100}] } }
const mark: Artwork = { type:'svg', name:'Mark', id:'mark', paths:['M-9 0H9V3H-9Z'],
  x:12, y:-85, rotation:0, scale:1, color:'#ffffff' }

test('scale by distance or four points with a fitted center, rejecting degenerate inputs', () => {
  const scale = calibrate({ pixels:[{x:0,y:0},{x:300,y:400}], mm:100 },1600,1600)
  assert.equal(scale.estimatedMmPerPixel,.2)
  const fit = calibrate({ pixels, mm:110 },1600,1600)
  assert.ok(Math.abs(fit.estimatedMmPerPixel - .1904) < .0001)
  assert.ok(Math.hypot(fit.fittedCenterPx[0]-800,fit.fittedCenterPx[1]-807.9) < 1)
  assert.throws(() => calibrate({ pixels:[pixels[0],pixels[0]],mm:1 },1600,1600))
  assert.throws(() => calibrate({ pixels:[1,2,3,4].map(x => ({x,y:1})),mm:1 },1600,1600))
})

test('photo points stay on the image when changing scale and saving a custom template', () => {
  const next = reproject(draft, {pixels, mm:110})
  const original = toPhoto(draft.boundary!.points[0],frame(draft).calibration)
  const design = { surface:next.surface, sector, layers:[mark] }
  const saved = openProject(JSON.stringify({version:2, template:'photo', design}))
  const restored = toPhoto(saved.surface.boundary!.points[0],frame(saved.surface).calibration)
  assert.ok(Math.hypot(original[0]-restored[0], original[1]-restored[1]) < 1e-8)
  const placement = measure(mark,engravingArea(next.surface,sector),{} as Fonts)
  assert.throws(() => artworkSvg([placement],draft))
  assert.throws(() => artworkSvg([placement],{...next.surface,boundary:null}))
  assert.equal(placement.bounds!.width,18)
  assert.match(artworkSvg([placement],saved.surface),/M3,-85h18/)
})

test('outer clearance shrinks the area and expands a circular exclusion', () => {
  const surface: Surface = { ...draft, clearance:2,
    exclusions:[{kind:'Circle',points:[{x:0,y:0},{x:5,y:0}]}] }
  const area = engravingArea(surface,sector)
  const contains = (x:number) => area.contains(new paper.Point(x,0))
  assert.equal(contains(6.9),false)
  assert.equal(contains(7.1),true)
  assert.equal(contains(87.9),true)
  assert.equal(contains(88.1),false)
  assert.ok(engravingArea({...surface,clearance:100},sector).isEmpty())
})

test('an exclusion in a widened sector rejects a shape over the photographed bore', () => {
  const [center] = frame(exampleSurface).points
  const area = engravingArea({ ...exampleSurface, clearance:1,
    exclusions:[{kind:'Circle',points:[center,{x:center.x+7,y:center.y}]}] },{...sector,inner:40})
  assert.ok(!measure({...mark,...center},area,{} as Fonts).valid)
  assert.ok(measure(mark,area,{} as Fonts).valid)
})

test('a full ring has no clearance seam at twelve o’clock', () => {
  const ring = engravingArea({ ...exampleSurface, clearance:1 },{...sector,sweep:360})
  for (const y of [-85,85]) assert.ok(ring.contains(new paper.Point(0,y)))
  assert.ok(!ring.contains(new paper.Point(0,0)))
})
