import { PDFDocument, PrintScaling, StandardFonts, rgb } from 'pdf-lib'
import paper from 'paper'
import contours from '../../references/chainring/contours.json' with { type: 'json' }
import example from '../../references/chainring/template.json' with { type: 'json' }
import { toItem, type Measured, type Point } from '../geometry/geometry.ts'
import { frame, type Surface } from '../geometry/surface.ts'
import { outputLayout } from './output.ts'

const pt = (mm: number) => (mm * 72) / 25.4
const format = (mm: number) => Number(mm.toFixed(3))
const inset = 16,
  top = 54,
  bottom = 64
const papers = [
  { name: 'A4', width: 210, height: 297 },
  { name: 'A4', width: 297, height: 210 },
  { name: 'A3', width: 297, height: 420 },
  { name: 'A3', width: 420, height: 297 },
  { name: 'A2', width: 420, height: 594 },
  { name: 'A2', width: 594, height: 420 },
]

// The measured tooth spans one pitch relative to the original fitted center.
// Reconstruct in photo pixels before applying the user's current calibration.
function referenceOutline() {
  const [cx, cy] = example.calibration.fittedCenterPx
  const pitch = 360 / contours.teeth
  const zero = new paper.Point(0, 0)
  const perimeter = new paper.Path()
  const last = contours.toothCubicsPx.at(-1)!
  perimeter.moveTo(new paper.Point(last[4], last[5]).rotate(-pitch, zero))
  for (let i = 0; i < contours.teeth; i++) {
    const point = (x: number, y: number) => new paper.Point(x, y).rotate(i * pitch, zero)
    for (const [x1, y1, x2, y2, x, y] of contours.toothCubicsPx)
      perimeter.cubicCurveTo(point(x1, y1), point(x2, y2), point(x, y))
  }
  perimeter.closePath()
  perimeter.translate(new paper.Point(cx, cy))
  const holes = Object.values(example.calibration.holeCentersPx).map(
    ([x, y]) => new paper.Path.Circle(new paper.Point(x, y), contours.boreRadiusPx).pathData,
  )
  return { paths: [perimeter.pathData, contours.openingPx.join(' '), ...holes], bounds: perimeter.bounds }
}

export const chainringOutline = referenceOutline()

// Coordinates in this plan are millimetres from the sheet's top left.
// The sample can omit white photo margins, but must include all teeth and ink.
export function placementPlan(measured: Measured[], surface: Surface) {
  const layout = outputLayout(measured, surface)
  if ('reason' in layout) throw Error(layout.reason)
  const { bounds } = layout
  const { calibration, points } = frame(surface)
  const scale = calibration.estimatedMmPerPixel
  const { bounds: rim } = chainringOutline
  const first = surface.photo ? [0, 0] : [rim.left, rim.top]
  const last = surface.photo ? [surface.photo.width, surface.photo.height] : [rim.right, rim.bottom]
  const a = toItem(first, calibration),
    b = toItem(last, calibration)
  const left = Math.min(a.x, bounds.left, -6),
    right = Math.max(b.x, bounds.right, 6)
  const upper = Math.min(a.y, bounds.top, -6),
    lower = Math.max(b.y, bounds.bottom, 6)
  const minW = Math.ceil(right - left + 2 * inset),
    minH = Math.ceil(lower - upper + top + bottom)
  const sheet = papers.find((s) => s.width >= minW && s.height >= minH) ?? {
    name: 'Custom',
    width: Math.max(210, minW),
    height: Math.max(210, minH),
  }
  if (Math.max(sheet.width, sheet.height) > 5080)
    throw Error('This item exceeds the 1:1 PDF page limit of 5080 mm.')
  const origin = { x: (sheet.width - left - right) / 2, y: (sheet.height + top - bottom - upper - lower) / 2 }
  const position = (p: Point) => ({ x: origin.x + p.x, y: origin.y + p.y })
  const photo = {
    x: origin.x - layout.origin.x,
    y: origin.y - layout.origin.y,
    width: layout.width,
    height: layout.height,
  }
  // The actual bores stay registered to the original photo even after user recalibration.
  const targets = surface.photo
    ? points
    : Object.values(example.calibration.holeCentersPx).map((p) => toItem(p, calibration))
  return { sheet, origin, photo, scale, bounds, targets: targets.map(position) }
}

async function photoJpeg(src: string) {
  const image = new Image()
  image.src = src
  await image.decode()
  const canvas = document.createElement('canvas')
  const ratio = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight))
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
  const context = canvas.getContext('2d')
  if (!context) throw Error('Could not prepare the photo for printing.')
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.92)
}

export async function placementPdf(measured: Measured[], surface: Surface) {
  const { sheet, origin, photo, scale, targets, bounds } = placementPlan(measured, surface)
  const { width: w, height: h } = sheet
  const doc = await PDFDocument.create()
  doc.setTitle('Engraving placement - actual size')
  doc.setCreator('Engraving Studio')
  doc.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None)
  const page = doc.addPage([pt(w), pt(h)])
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0, 0, 0),
    navy = rgb(0.08, 0.15, 0.22),
    blue = rgb(0.04, 0.34, 0.58)
  const outline = rgb(0.37, 0.47, 0.54),
    rule = rgb(0.68, 0.75, 0.79)
  const at = (x: number, y: number) => ({ x: pt(x), y: pt(h - y) })
  function label(
    text: string,
    x: number,
    y: number,
    size: number,
    strong = false,
    color = navy,
    right = false,
  ) {
    const font = strong ? bold : regular
    const position = at(x, y)
    if (right) position.x -= font.widthOfTextAtSize(text, size)
    page.drawText(text, { ...position, size, font, color })
  }
  function line(x: number, y: number, x2: number, y2: number, color = rule, thickness = 0.22) {
    page.drawLine({ start: at(x, y), end: at(x2, y2), color, thickness: pt(thickness) })
  }
  function cross({ x, y }: Point, radius: number) {
    line(x - radius, y, x + radius, y, blue, 0.25)
    line(x, y - radius, x, y + radius, blue, 0.25)
    page.drawCircle({ ...at(x, y), size: pt(radius / 2), borderColor: blue, borderWidth: pt(0.22) })
  }

  const end = w - inset
  label('ENGRAVING STUDIO', inset, 16, 10, true, blue)
  label(sheet.name + '    /    ' + w + ' x ' + h + ' mm    /    1:1', end, 16, 10, true, blue, true)
  label('Placement sheet', inset, 29, 25, true)
  label(
    surface.photo
      ? 'Match the photo orientation and reference points.'
      : 'PASS QUEST 56T   /   Front face   /   Logo on the left',
    inset,
    38,
    10,
  )
  label('ARTWORK SIZE', end, 26, 8, true, blue, true)
  label(format(bounds.width) + ' x ' + format(bounds.height) + ' mm', end, 32, 12, true, navy, true)
  label(
    'Center offset    X ' + format(bounds.center.x) + '    Y ' + format(bounds.center.y) + ' mm',
    end,
    38,
    9,
    false,
    navy,
    true,
  )
  line(inset, 44, end, 44)
  if (surface.photo) {
    const image = await doc.embedJpg(await photoJpeg(surface.photo.src))
    page.drawImage(image, {
      ...at(photo.x, photo.y + photo.height),
      width: pt(photo.width),
      height: pt(photo.height),
      opacity: 0.22,
    })
    page.drawRectangle({
      ...at(photo.x, photo.y + photo.height),
      width: pt(photo.width),
      height: pt(photo.height),
      borderWidth: pt(0.18),
      borderColor: rule,
    })
  } else {
    for (const path of chainringOutline.paths)
      page.drawSvgPath(path, {
        ...at(photo.x, photo.y),
        scale: pt(scale),
        borderColor: outline,
        borderWidth: 0.23 / scale,
      })
  }
  for (const target of targets) cross(target, 3.8)
  cross(origin, 6)
  for (const layer of measured) {
    for (const path of layer.paths)
      page.drawSvgPath(path, { ...at(origin.x, origin.y), scale: pt(1), color: ink })
  }

  line(inset, h - 54, end, h - 54)
  label('REGISTRATION', inset, h - 45, 9, true, blue)
  label(
    surface.photo
      ? 'Use the small crosses to align the photo.'
      : 'Align the four crosses with the bolt centers.',
    inset,
    h - 38,
    10,
    true,
  )
  label(
    'Origin from top left    X ' + format(origin.x) + '    Y ' + format(origin.y) + ' mm',
    inset,
    h - 32,
    9,
  )
  label('Large cross = origin. X points right, Y down.', inset, h - 27, 9)
  label(
    surface.photo
      ? 'Check the image against the actual item.'
      : 'Photo-derived outline. Check against the part.',
    inset,
    h - 22,
    9,
  )
  label('Black areas show the engraving.', inset, h - 17, 10, true)
  const start = end - 100
  label('PRINT CHECK', start, h - 45, 9, true, blue)
  label('Print at actual size (100%). Disable page fitting.', start, h - 38, 10, true)
  label('Measure 100 mm between the end ticks.', start, h - 32, 9)
  const barY = h - 23
  line(start, barY, end, barY, navy, 0.35)
  for (let i = 0; i <= 10; i++) {
    const x = start + i * 10
    line(x, barY - (i % 5 === 0 ? 4 : 2), x, barY + 1, navy, 0.3)
  }
  label('0', start, h - 16, 9, true)
  label('50', start + 48, h - 16, 9, true)
  label('100 mm', end, h - 16, 9, true, navy, true)
  return doc.save()
}
