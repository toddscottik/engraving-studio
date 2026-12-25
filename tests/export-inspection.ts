import { inflateSync } from 'node:zlib'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib'

export const PDF_COLOR_BLUE = '0.04 0.34 0.58'
export const PDF_COLOR_NAVY = '0.08 0.15 0.22'
export const PDF_COLOR_RULE = '0.68 0.75 0.79'
export const PDF_COLOR_INK = '0 0 0'

export const mmPerPt = 25.4 / 72

export function ptToMm(points: number): number {
  return points * mmPerPt
}

export function mmToPt(mm: number): number {
  return (mm * 72) / 25.4
}

export type PdfPoint = { x: number; y: number }

export function pdfPageContentStream(doc: PDFDocument, pageIndex = 0): string {
  const content = doc.getPage(pageIndex).node.Contents()
  if (!content) return ''
  const refs = content instanceof PDFArray ? content.asArray() : [content]
  return refs
    .map((ref) => {
      const raw = doc.context.lookup(ref)
      if (!(raw instanceof PDFRawStream)) throw new Error('Expected a raw PDF content stream.')
      const bytes = Buffer.from(raw.getContents())
      try {
        return inflateSync(bytes).toString('latin1')
      } catch {
        return bytes.toString('latin1')
      }
    })
    .join('\n')
}

type Matrix = [number, number, number, number, number, number]
const identity: Matrix = [1, 0, 0, 1, 0, 0]

function multiply(left: Matrix, right: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = left
  const [a2, b2, c2, d2, e2, f2] = right
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ]
}

function apply(matrix: Matrix, point: PdfPoint): PdfPoint {
  const [a, b, c, d, e, f] = matrix
  return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f }
}

export type PdfSegment = {
  from: PdfPoint
  to: PdfPoint
  strokeColor: string | null
  width: number | null
}

export type PdfBlock = {
  lines: string[]
  fillColor: string | null
  strokeColor: string | null
  width: number | null
  filled: boolean
  stroked: boolean
  points: PdfPoint[]
  segments: PdfSegment[]
}

function matrixFromCm(line: string): Matrix | null {
  const match = /^([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) cm$/.exec(line)
  if (!match) return null
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  ]
}

function analyzeBlock(lines: string[]): PdfBlock {
  let matrix: Matrix = identity
  let fillColor: string | null = null
  let strokeColor: string | null = null
  let width: number | null = null
  let filled = false
  let stroked = false
  let current: PdfPoint | null = null
  let subpathStart: PdfPoint | null = null
  const points: PdfPoint[] = []
  const segments: PdfSegment[] = []

  const record = (rawX: number, rawY: number): PdfPoint => {
    const point = apply(matrix, { x: rawX, y: rawY })
    points.push(point)
    return point
  }

  for (const line of lines) {
    const cm = matrixFromCm(line)
    if (cm) {
      matrix = multiply(matrix, cm)
      continue
    }
    const fill = /^([\d.]+ [\d.]+ [\d.]+) rg$/.exec(line)
    if (fill) {
      fillColor = fill[1]
      continue
    }
    const stroke = /^([\d.]+ [\d.]+ [\d.]+) RG$/.exec(line)
    if (stroke) {
      strokeColor = stroke[1]
      continue
    }
    const lineWidth = /^([\d.]+) w$/.exec(line)
    if (lineWidth) {
      width = Number(lineWidth[1])
      continue
    }
    if (line === 'f' || line === 'F' || line === 'f*') {
      filled = true
      continue
    }
    if (line === 'S' || line === 's') {
      if (line === 's' && current && subpathStart) {
        const to = apply(matrix, subpathStart)
        segments.push({ from: current, to, strokeColor, width })
        current = to
      }
      stroked = true
      continue
    }
    const move = /^([-\d.]+) ([-\d.]+) m$/.exec(line)
    if (move) {
      current = record(Number(move[1]), Number(move[2]))
      subpathStart = current
      continue
    }
    const lineTo = /^([-\d.]+) ([-\d.]+) l$/.exec(line)
    if (lineTo) {
      const to = record(Number(lineTo[1]), Number(lineTo[2]))
      if (current) segments.push({ from: current, to, strokeColor, width })
      current = to
      continue
    }
    const curve = /^([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) c$/.exec(line)
    if (curve) {
      record(Number(curve[1]), Number(curve[2]))
      record(Number(curve[3]), Number(curve[4]))
      current = record(Number(curve[5]), Number(curve[6]))
      continue
    }
    if (line === 'h' && current && subpathStart) {
      segments.push({ from: current, to: subpathStart, strokeColor, width })
      current = subpathStart
    }
  }
  return { lines, fillColor, strokeColor, width, filled, stroked, points, segments }
}

export function pdfBlocks(stream: string): PdfBlock[] {
  const blocks: string[][] = []
  const lines = stream.split(/\r?\n/)
  let depth = 0
  let current: string[] | null = null
  for (const line of lines) {
    if (line === 'q') {
      if (depth === 0) current = []
      else current?.push(line)
      depth += 1
      continue
    }
    if (line === 'Q') {
      if (depth === 0) continue
      depth -= 1
      if (depth === 0) {
        if (current) blocks.push(current)
        current = null
      } else {
        current?.push(line)
      }
      continue
    }
    if (depth > 0 && current) current.push(line)
  }
  return blocks.map(analyzeBlock)
}

export type PdfBounds = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
  centerX: number
  centerY: number
}

export function boundsOfPagePoints(points: PdfPoint[], pageHeightMm: number): PdfBounds {
  const converted = points.map((point) => ({
    x: ptToMm(point.x),
    y: pageHeightMm - ptToMm(point.y),
  }))
  const xs = converted.map((point) => point.x)
  const ys = converted.map((point) => point.y)
  const left = Math.min(...xs)
  const right = Math.max(...xs)
  const top = Math.min(...ys)
  const bottom = Math.max(...ys)
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
  }
}

export function pdfFilledBounds(stream: string, fillColor: string, pageHeightMm: number): PdfBounds[] {
  return pdfBlocks(stream)
    .filter((block) => block.filled && block.fillColor === fillColor && block.points.length > 0)
    .map((block) => boundsOfPagePoints(block.points, pageHeightMm))
}

export function pdfStrokedBounds(stream: string, strokeColor: string, pageHeightMm: number): PdfBounds[] {
  return pdfBlocks(stream)
    .filter((block) => block.stroked && block.strokeColor === strokeColor && block.points.length > 0)
    .map((block) => boundsOfPagePoints(block.points, pageHeightMm))
}

export type PdfSegmentPageMm = {
  from: { x: number; y: number }
  to: { x: number; y: number }
  strokeColor: string | null
  width: number | null
}

export function pdfSegmentsPageMm(stream: string, pageHeightMm: number): PdfSegmentPageMm[] {
  return pdfBlocks(stream).flatMap((block) =>
    block.segments.map((segment) => ({
      from: {
        x: ptToMm(segment.from.x),
        y: pageHeightMm - ptToMm(segment.from.y),
      },
      to: {
        x: ptToMm(segment.to.x),
        y: pageHeightMm - ptToMm(segment.to.y),
      },
      strokeColor: segment.strokeColor,
      width: segment.width,
    })),
  )
}

export type PdfCrossMarker = {
  x: number
  y: number
  radius: number
}

export function pdfCrossMarkers(stream: string, pageHeightMm: number): PdfCrossMarker[] {
  const segments = pdfSegmentsPageMm(stream, pageHeightMm).filter(
    (segment) => segment.strokeColor === PDF_COLOR_BLUE,
  )
  const groups = new Map<
    string,
    {
      x: number
      y: number
      horizontal: number | null
      vertical: number | null
      horizontalAt: number
      verticalAt: number
    }
  >()
  const groupFor = (x: number, y: number) => {
    const key = `${x.toFixed(3)},${y.toFixed(3)}`
    let group = groups.get(key)
    if (!group) {
      group = { x, y, horizontal: null, vertical: null, horizontalAt: 0, verticalAt: 0 }
      groups.set(key, group)
    }
    return group
  }
  for (const segment of segments) {
    const dx = Math.abs(segment.to.x - segment.from.x)
    const dy = Math.abs(segment.to.y - segment.from.y)
    if (dy < 1e-6 && dx > 1e-6) {
      const centerX = (segment.from.x + segment.to.x) / 2
      const group = groupFor(centerX, segment.from.y)
      group.horizontal = dx
      group.horizontalAt = segment.from.x
    } else if (dx < 1e-6 && dy > 1e-6) {
      const centerY = (segment.from.y + segment.to.y) / 2
      const group = groupFor(segment.from.x, centerY)
      group.vertical = dy
      group.verticalAt = segment.from.y
    }
  }
  return [...groups.values()]
    .filter((group) => group.horizontal !== null && group.vertical !== null)
    .map((group) => {
      if (group.horizontal === null || group.vertical === null) {
        throw new Error('Cross marker is missing a line.')
      }
      if (Math.abs(group.horizontal - group.vertical) > 1e-4) {
        throw new Error('Cross marker is not symmetric.')
      }
      return { x: group.x, y: group.y, radius: group.horizontal / 2 }
    })
}

export function pdfImageCount(doc: PDFDocument): number {
  return doc.context
    .enumerateIndirectObjects()
    .filter(
      ([, object]) =>
        object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image',
    ).length
}

export type PdfImageMetadata = {
  width: number | null
  height: number | null
  bitsPerComponent: number | null
  filter: string | null
}

export function pdfImageMetadata(doc: PDFDocument): PdfImageMetadata[] {
  return doc.context.enumerateIndirectObjects().flatMap(([, object]) => {
    if (
      !(object instanceof PDFRawStream) ||
      object.dict.get(PDFName.of('Subtype'))?.toString() !== '/Image'
    ) {
      return []
    }
    const numberValue = (key: string) => {
      const value = object.dict.get(PDFName.of(key))
      return value instanceof PDFNumber ? value.asNumber() : null
    }
    return [
      {
        width: numberValue('Width'),
        height: numberValue('Height'),
        bitsPerComponent: numberValue('BitsPerComponent'),
        filter: object.dict.get(PDFName.of('Filter'))?.toString() ?? null,
      },
    ]
  })
}

export type PdfAffineMatrix = [number, number, number, number, number, number]

export type PdfImageDraw = {
  matrix: PdfAffineMatrix
  matrices: PdfAffineMatrix[]
  graphicsStates: string[]
  imageName: string
}

function parseMatrix(line: string): PdfAffineMatrix | null {
  const cm = matrixFromCm(line)
  if (!cm) return null
  return cm
}

export function pdfImageDraws(stream: string): PdfImageDraw[] {
  return pdfBlocks(stream).flatMap((block) => {
    let matrix: PdfAffineMatrix = [...identity]
    const matrices: PdfAffineMatrix[] = []
    const graphicsStates: string[] = []
    let imageName: string | null = null
    for (const line of block.lines) {
      const cm = parseMatrix(line)
      if (cm) {
        matrices.push(cm)
        matrix = multiply(matrix, cm)
        continue
      }
      const gs = /^\/([^\s]+) gs$/.exec(line)
      if (gs) {
        graphicsStates.push(`/${gs[1]}`)
        continue
      }
      const draw = /^\/([^\s]+) Do$/.exec(line)
      if (draw) imageName = `/${draw[1]}`
    }
    if (!imageName) return []
    return [{ matrix, matrices, graphicsStates, imageName }]
  })
}

export function pdfMatrixPointToPageMm(
  matrix: PdfAffineMatrix,
  point: { u: number; v: number },
  pageHeightMm: number,
): { x: number; y: number } {
  const [a, b, c, d, e, f] = matrix
  const xPt = a * point.u + c * point.v + e
  const yPt = b * point.u + d * point.v + f
  return { x: ptToMm(xPt), y: pageHeightMm - ptToMm(yPt) }
}

export function pdfExtGStateAlpha(doc: PDFDocument, graphicsStateName: string, pageIndex = 0): number | null {
  const resources = doc.getPage(pageIndex).node.Resources()
  if (!(resources instanceof PDFDict)) return null
  const states = resources.lookup(PDFName.of('ExtGState'))
  if (!(states instanceof PDFDict)) return null
  const key = graphicsStateName.replace(/^\//, '')
  const state = states.lookup(PDFName.of(key))
  if (!(state instanceof PDFDict)) return null
  const alpha = state.lookup(PDFName.of('ca'))
  return alpha instanceof PDFNumber ? alpha.asNumber() : null
}

export function pdfPageSizeMm(doc: PDFDocument, pageIndex = 0): { width: number; height: number } {
  const page = doc.getPage(pageIndex)
  return { width: ptToMm(page.getWidth()), height: ptToMm(page.getHeight()) }
}

export type SvgMark = {
  width: number
  height: number
  viewBoxLeft: number
  viewBoxTop: number
  viewBoxWidth: number
  viewBoxHeight: number
  pathData: string[]
}

export function parseArtworkSvg(svg: string): SvgMark {
  const width = /<svg[^>]*\bwidth="([\d.]+)mm"/.exec(svg)?.[1]
  const height = /<svg[^>]*\bheight="([\d.]+)mm"/.exec(svg)?.[1]
  const viewBox = /<svg[^>]*\bviewBox="([^"]+)"/.exec(svg)?.[1]
  if (!width || !height || !viewBox) throw new Error('Expected a dimensioned SVG with a viewBox.')
  const [left, top, boxWidth, boxHeight] = viewBox.split(' ').map(Number)
  const pathData = [...svg.matchAll(/<path d="([^"]*)"\/>/g)].map((match) => match[1])
  return {
    width: Number(width),
    height: Number(height),
    viewBoxLeft: left,
    viewBoxTop: top,
    viewBoxWidth: boxWidth,
    viewBoxHeight: boxHeight,
    pathData,
  }
}
