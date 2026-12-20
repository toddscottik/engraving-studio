import type { Measured } from '../geometry/geometry.ts'
import { exampleSurface, frame, type Surface } from '../geometry/surface.ts'

// Keep the full calibrated page. Cropping to the ink would lose its registration
// relative to the item. The artwork paths already use item millimetres.
export function outputLayout(measured: Measured[], surface: Surface) {
  const { width, height, offset, scaled, diameter } = frame(surface)
  if (!scaled) return { reason: 'Set the photo scale in Template.' }
  if (surface.boundary === null) return { reason: 'Mark an engraving area in Template.' }
  let bounds: Measured['bounds']
  for (const layer of measured) {
    if (!layer.valid || !layer.bounds || !layer.paths.length || layer.bounds.isEmpty())
      return { reason: layer.error || 'Invalid placement. Move all artwork inside the engraving area.' }
    bounds = bounds ? bounds.unite(layer.bounds) : layer.bounds
  }
  if (!bounds) return { reason: 'Add artwork to export.' }
  return {
    width,
    height,
    bounds,
    origin: { x: -offset.x, y: -offset.y },
    reference: diameter ? 'Fitted circle center' : 'Photo center',
  }
}

// Remove floating-point noise from the page values only. Keep the measured
// paths identical to those displayed on the canvas.
const mm = (value: number) => Number(value.toFixed(6))

export function artworkSvg(measured: Measured[], surface: Surface = exampleSurface) {
  const layout = outputLayout(measured, surface)
  if ('reason' in layout) throw Error(layout.reason)
  const { width, height, origin, reference } = layout
  const box = [-origin.x, -origin.y, width, height].map(mm).join(' ')
  const description =
    reference +
    ' at (' +
    mm(origin.x) +
    ', ' +
    mm(origin.y) +
    ') mm from the top left. Item origin (0, 0). X increases right and Y increases down. One unit equals 1 mm.'
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      mm(width) +
      'mm" height="' +
      mm(height) +
      'mm" viewBox="' +
      box +
      '" fill="black" stroke="none">',
    '<desc>' + description + '</desc>',
    ...measured.flatMap((layer) => layer.paths.map((d) => '<path d="' + d + '"/>')),
    '</svg>',
  ].join('\n')
}
