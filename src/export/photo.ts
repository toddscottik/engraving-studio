// Pure archived-raster inspection for deterministic placement PDFs. No DOM,
// canvas, pixel buffer or image decode happens here: only bounded header,
// metadata and chunk/segment structure parsing before any pdf-lib embedding.

import { validatePngZlibImage, type DeflateImageRowPlan } from './deflate.ts'

export const maxPlacementPhotoPixels = 16_777_216
export const maxPlacementPhotoDimension = 8192

export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

export type RasterPhotoMetadata = {
  type: 'png' | 'jpeg'
  // Raw stored pixel dimensions before EXIF orientation is applied.
  width: number
  height: number
  orientation: ExifOrientation
}

export type OrderArchivedPhoto = RasterPhotoMetadata & {
  bytes: Uint8Array
}

const archivedPhotoPattern = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const jpegSofMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

let crcTable: Uint32Array | undefined

function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let index = 0; index < 256; index++) {
      let value = index
      for (let bit = 0; bit < 8; bit++) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      }
      crcTable[index] = value >>> 0
    }
  }
  let crc = 0xffffffff
  for (let index = start; index < end; index++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[index]) & 0xff]
  }
  return (crc ^ 0xffffffff) >>> 0
}

function u16be(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1]
}

function u32be(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
  )
}

function readU16(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  return littleEndian ? bytes[offset] | (bytes[offset + 1] << 8) : (bytes[offset] << 8) | bytes[offset + 1]
}

function readU32(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (littleEndian) {
    return (
      (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
    )
  }
  return u32be(bytes, offset)
}

export function assertPlacementPhotoBudget(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Archived photo dimensions are invalid.')
  }
  if (width > maxPlacementPhotoDimension || height > maxPlacementPhotoDimension) {
    throw new Error('Archived photo dimensions exceed the placement export limit.')
  }
  if (width > Math.floor(maxPlacementPhotoPixels / height)) {
    throw new Error('Archived photo pixel count exceeds the placement export limit.')
  }
}

export function orientedPhotoDimensions(
  photo: Pick<RasterPhotoMetadata, 'width' | 'height' | 'orientation'>,
): { width: number; height: number } {
  return photo.orientation >= 5
    ? { width: photo.height, height: photo.width }
    : { width: photo.width, height: photo.height }
}

export function assertArchivedPhotoDimensions(
  photo: Pick<RasterPhotoMetadata, 'width' | 'height' | 'orientation'>,
  archivedWidth: number,
  archivedHeight: number,
): void {
  if (
    !Number.isInteger(archivedWidth) ||
    !Number.isInteger(archivedHeight) ||
    archivedWidth <= 0 ||
    archivedHeight <= 0
  ) {
    throw new Error('Archived photo dimensions are invalid.')
  }
  const oriented = orientedPhotoDimensions(photo)
  if (oriented.width !== archivedWidth || oriented.height !== archivedHeight) {
    throw new Error('Archived photo dimensions do not match the stored photo.')
  }
}

// TIFF header + IFD0 Orientation (0x0112) parser, bounds-safe with defaults
// handled by callers. Returns null when the TIFF/EXIF structure is missing,
// malformed or the orientation is outside 1..8 (callers keep default 1).
function tiffOrientation(bytes: Uint8Array, start: number, length: number): ExifOrientation | null {
  if (start < 0 || length < 8 || start + length > bytes.length) return null
  const first = bytes[start]
  const second = bytes[start + 1]
  let littleEndian: boolean
  if (first === 0x49 && second === 0x49) littleEndian = true
  else if (first === 0x4d && second === 0x4d) littleEndian = false
  else return null
  if (readU16(bytes, start + 2, littleEndian) !== 42) return null
  const ifdOffset = readU32(bytes, start + 4, littleEndian)
  if (ifdOffset > length - 2) return null
  const ifdStart = start + ifdOffset
  const entryCount = readU16(bytes, ifdStart, littleEndian)
  const entriesStart = ifdStart + 2
  if (entriesStart > start + length) return null
  if (entryCount > Math.floor((start + length - entriesStart) / 12)) return null
  for (let index = 0; index < entryCount; index++) {
    const entry = entriesStart + index * 12
    const tag = readU16(bytes, entry, littleEndian)
    if (tag !== 0x0112) continue
    const type = readU16(bytes, entry + 2, littleEndian)
    const count = readU32(bytes, entry + 4, littleEndian)
    if (count !== 1) return null
    let value: number
    if (type === 3) value = readU16(bytes, entry + 8, littleEndian)
    else if (type === 4) value = readU32(bytes, entry + 8, littleEndian)
    else return null
    return value >= 1 && value <= 8 ? (value as ExifOrientation) : null
  }
  return null
}

function jpegExifOrientation(
  bytes: Uint8Array,
  payloadStart: number,
  payloadLength: number,
): ExifOrientation | null {
  if (payloadLength < 6) return null
  const marker = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]
  for (let index = 0; index < marker.length; index++) {
    if (bytes[payloadStart + index] !== marker[index]) return null
  }
  return tiffOrientation(bytes, payloadStart + 6, payloadLength - 6)
}

function pngExifOrientation(
  bytes: Uint8Array,
  payloadStart: number,
  payloadLength: number,
): ExifOrientation | null {
  if (payloadLength >= 8) {
    const first = bytes[payloadStart]
    const second = bytes[payloadStart + 1]
    if ((first === 0x49 && second === 0x49) || (first === 0x4d && second === 0x4d)) {
      return tiffOrientation(bytes, payloadStart, payloadLength)
    }
  }
  if (payloadLength >= 14) {
    const prefix = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]
    let matches = true
    for (let index = 0; index < prefix.length; index++) {
      if (bytes[payloadStart + index] !== prefix[index]) {
        matches = false
        break
      }
    }
    if (matches) return tiffOrientation(bytes, payloadStart + 6, payloadLength - 6)
  }
  return null
}

class JpegUnsupportedModeError extends Error {
  constructor() {
    super('Archived JPEG image uses an unsupported encoding mode.')
  }
}

type JpegFrameComponent = {
  id: number
  h: number
  v: number
  tq: number
}

type JpegFrame = {
  width: number
  height: number
  components: JpegFrameComponent[]
  maxH: number
  maxV: number
}

type HuffmanTable = {
  symbols: Uint8Array
  minCode: Int32Array
  maxCode: Int32Array
  firstIndex: Int32Array
}

function jpegCorrupt(): never {
  throw new Error('Archived JPEG image is corrupt or truncated.')
}

function buildHuffmanTable(counts: Uint8Array, symbols: Uint8Array, isDc: boolean): HuffmanTable {
  for (const symbol of symbols) {
    if (isDc) {
      if (symbol > 11) jpegCorrupt()
    } else if (symbol !== 0x00 && symbol !== 0xf0) {
      const size = symbol & 0x0f
      if (size < 1 || size > 10) jpegCorrupt()
    }
  }
  const minCode = new Int32Array(17)
  const maxCode = new Int32Array(17)
  const firstIndex = new Int32Array(17)
  let code = 0
  let index = 0
  for (let bitLength = 1; bitLength <= 16; bitLength++) {
    const count = counts[bitLength - 1]
    if (code + count > 1 << bitLength) jpegCorrupt()
    minCode[bitLength] = code
    maxCode[bitLength] = count > 0 ? code + count - 1 : -1
    firstIndex[bitLength] = index
    index += count
    code = (code + count) << 1
  }
  return { symbols, minCode, maxCode, firstIndex }
}

function parseQuantizationTables(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
  quantDefined: boolean[],
): void {
  let position = payloadStart
  let parsedAny = false
  while (position < payloadEnd) {
    if (position + 1 > payloadEnd) jpegCorrupt()
    const spec = bytes[position++]
    const precision = spec >> 4
    const tableId = spec & 0x0f
    if ((precision !== 0 && precision !== 1) || tableId > 3) jpegCorrupt()
    const tableBytes = 64 * (precision + 1)
    if (position + tableBytes > payloadEnd) jpegCorrupt()
    quantDefined[tableId] = true
    position += tableBytes
    parsedAny = true
  }
  if (!parsedAny) jpegCorrupt()
}

function parseHuffmanTables(
  bytes: Uint8Array,
  payloadStart: number,
  payloadEnd: number,
  dcTables: Array<HuffmanTable | undefined>,
  acTables: Array<HuffmanTable | undefined>,
): void {
  let position = payloadStart
  let parsedAny = false
  while (position < payloadEnd) {
    if (position + 17 > payloadEnd) jpegCorrupt()
    const spec = bytes[position++]
    const tableClass = spec >> 4
    const tableId = spec & 0x0f
    if ((tableClass !== 0 && tableClass !== 1) || tableId > 3) jpegCorrupt()
    const counts = new Uint8Array(16)
    let total = 0
    for (let index = 0; index < 16; index++) {
      const count = bytes[position++]
      counts[index] = count
      total += count
    }
    if (total === 0 || total > 256 || position + total > payloadEnd) jpegCorrupt()
    const symbols = bytes.slice(position, position + total)
    position += total
    const table = buildHuffmanTable(counts, symbols, tableClass === 0)
    if (tableClass === 0) dcTables[tableId] = table
    else acTables[tableId] = table
    parsedAny = true
  }
  if (!parsedAny) jpegCorrupt()
}

function inspectJpeg(bytes: Uint8Array): RasterPhotoMetadata {
  const length = bytes.length
  if (length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    jpegCorrupt()
  }
  const quantDefined = [false, false, false, false]
  const dcTables: Array<HuffmanTable | undefined> = [undefined, undefined, undefined, undefined]
  const acTables: Array<HuffmanTable | undefined> = [undefined, undefined, undefined, undefined]
  let restartInterval = 0
  let frame: JpegFrame | undefined
  let orientation: ExifOrientation = 1
  let orientationFound = false
  let seenSos = false
  let position = 2
  while (position < length) {
    if (bytes[position] !== 0xff) jpegCorrupt()
    while (position < length && bytes[position] === 0xff) position++
    if (position >= length) throw new Error('Archived JPEG image is truncated before EOI.')
    const marker = bytes[position++]
    if (marker === 0x00 || marker === 0xd8) jpegCorrupt()
    if (marker === 0xd9) throw new Error('Archived JPEG image is truncated before image data.')
    if (marker >= 0xd0 && marker <= 0xd7) jpegCorrupt()
    if (marker === 0x01) continue
    if (position + 2 > length) throw new Error('Archived JPEG image is truncated before EOI.')
    const segmentLength = u16be(bytes, position)
    if (segmentLength < 2) jpegCorrupt()
    const segmentEnd = position + segmentLength
    if (segmentEnd > length) throw new Error('Archived JPEG image is truncated before EOI.')
    const payloadStart = position + 2
    const payloadLength = segmentLength - 2
    if (jpegSofMarkers.has(marker)) {
      if (frame || seenSos || payloadLength < 6) jpegCorrupt()
      const precision = bytes[payloadStart]
      const frameHeight = u16be(bytes, payloadStart + 1)
      const frameWidth = u16be(bytes, payloadStart + 3)
      const componentCount = bytes[payloadStart + 5]
      if (frameWidth <= 0 || frameHeight <= 0) {
        throw new Error('Archived JPEG image has invalid dimensions.')
      }
      if (componentCount < 1 || componentCount > 4 || payloadLength !== 6 + 3 * componentCount) {
        jpegCorrupt()
      }
      // Enforce the placement raster budget from the header before any
      // entropy scan or pdf-lib embedding/allocation, even for SOF modes the
      // bounded baseline validator will omit/classify as unsupported.
      assertPlacementPhotoBudget(frameWidth, frameHeight)
      if (marker !== 0xc0 || precision !== 8) throw new JpegUnsupportedModeError()
      const components: JpegFrameComponent[] = []
      const componentIds = new Set<number>()
      let maxH = 1
      let maxV = 1
      let blocksPerMcu = 0
      for (let index = 0; index < componentCount; index++) {
        const base = payloadStart + 6 + index * 3
        const id = bytes[base]
        const sampling = bytes[base + 1]
        const tq = bytes[base + 2]
        const h = sampling >> 4
        const v = sampling & 0x0f
        if (h < 1 || h > 4 || v < 1 || v > 4 || tq > 3 || componentIds.has(id)) jpegCorrupt()
        componentIds.add(id)
        components.push({ id, h, v, tq })
        maxH = Math.max(maxH, h)
        maxV = Math.max(maxV, v)
        blocksPerMcu += h * v
      }
      if (blocksPerMcu > 10) jpegCorrupt()
      frame = { width: frameWidth, height: frameHeight, components, maxH, maxV }
    } else if (marker === 0xe1) {
      if (!orientationFound) {
        const parsed = jpegExifOrientation(bytes, payloadStart, payloadLength)
        if (parsed !== null) {
          orientation = parsed
          orientationFound = true
        }
      }
    } else if (marker === 0xdb) {
      parseQuantizationTables(bytes, payloadStart, segmentEnd, quantDefined)
    } else if (marker === 0xc4) {
      parseHuffmanTables(bytes, payloadStart, segmentEnd, dcTables, acTables)
    } else if (marker === 0xdd) {
      if (payloadLength !== 2) jpegCorrupt()
      restartInterval = u16be(bytes, payloadStart)
    } else if (marker === 0xcc) {
      throw new JpegUnsupportedModeError()
    } else if (marker === 0xda) {
      if (!frame || seenSos || payloadLength < 4) jpegCorrupt()
      const scanComponentCount = bytes[payloadStart]
      if (scanComponentCount < 1 || scanComponentCount > 4) jpegCorrupt()
      if (payloadLength !== 4 + 2 * scanComponentCount) jpegCorrupt()
      const scanComponents: Array<{
        component: JpegFrameComponent
        dcTable: HuffmanTable
        acTable: HuffmanTable
      }> = []
      const scanIds = new Set<number>()
      for (let index = 0; index < scanComponentCount; index++) {
        const id = bytes[payloadStart + 1 + index * 2]
        const selectors = bytes[payloadStart + 2 + index * 2]
        const dcId = selectors >> 4
        const acId = selectors & 0x0f
        const component = frame.components.find((entry) => entry.id === id)
        if (!component || scanIds.has(id) || dcId > 3 || acId > 3) jpegCorrupt()
        scanIds.add(id)
        const dcTable = dcTables[dcId]
        const acTable = acTables[acId]
        if (!dcTable || !acTable || !quantDefined[component.tq]) jpegCorrupt()
        scanComponents.push({ component, dcTable, acTable })
      }
      const spectralStart = bytes[payloadStart + 1 + scanComponentCount * 2]
      const spectralEnd = bytes[payloadStart + 2 + scanComponentCount * 2]
      const approximation = bytes[payloadStart + 3 + scanComponentCount * 2]
      if (spectralStart !== 0 || spectralEnd !== 63 || approximation !== 0) jpegCorrupt()
      if (!(
        (frame.components.length === 1 && scanComponents.length === 1) ||
        scanComponents.length === frame.components.length
      )) {
        // Multiple/partial sequential scans are structurally bounded but not
        // verified by this baseline single-scan validator: omit safely later.
        throw new JpegUnsupportedModeError()
      }
      seenSos = true
      let scanPosition = segmentEnd
      let bitBuffer = 0
      let bitCount = 0
      const readEntropyByte = (): number => {
        if (scanPosition >= length) throw new Error('Archived JPEG image is truncated before EOI.')
        const value = bytes[scanPosition++]
        if (value !== 0xff) return value
        if (scanPosition >= length) throw new Error('Archived JPEG image is truncated before EOI.')
        const next = bytes[scanPosition++]
        if (next === 0x00) return 0xff
        jpegCorrupt()
      }
      const readBit = (): number => {
        if (bitCount === 0) {
          bitBuffer = readEntropyByte()
          bitCount = 8
        }
        bitCount--
        return (bitBuffer >> bitCount) & 1
      }
      const skipBits = (count: number): void => {
        for (let index = 0; index < count; index++) readBit()
      }
      const readHuffman = (table: HuffmanTable): number => {
        let code = 0
        for (let bitLength = 1; bitLength <= 16; bitLength++) {
          code = (code << 1) | readBit()
          if (code <= table.maxCode[bitLength]) {
            const symbolIndex = table.firstIndex[bitLength] + code - table.minCode[bitLength]
            if (symbolIndex < 0 || symbolIndex >= table.symbols.length) jpegCorrupt()
            return table.symbols[symbolIndex]
          }
        }
        jpegCorrupt()
      }
      const decodeBlock = (scanIndex: number): void => {
        const tables = scanComponents[scanIndex]
        const dcSize = readHuffman(tables.dcTable)
        if (dcSize > 11) jpegCorrupt()
        if (dcSize > 0) skipBits(dcSize)
        let coefficient = 1
        while (coefficient < 64) {
          const symbol = readHuffman(tables.acTable)
          if (symbol === 0x00) break
          if (symbol === 0xf0) {
            coefficient += 16
            if (coefficient > 64) jpegCorrupt()
            continue
          }
          const run = symbol >> 4
          const size = symbol & 0x0f
          if (size < 1 || size > 10) jpegCorrupt()
          coefficient += run
          if (coefficient > 63) jpegCorrupt()
          skipBits(size)
          coefficient++
        }
      }
      const consumeRestartMarker = (): void => {
        bitBuffer = 0
        bitCount = 0
        if (scanPosition >= length || bytes[scanPosition] !== 0xff) jpegCorrupt()
        while (
          scanPosition + 1 < length &&
          bytes[scanPosition] === 0xff &&
          bytes[scanPosition + 1] === 0xff
        ) {
          scanPosition++
        }
        if (scanPosition + 1 >= length) throw new Error('Archived JPEG image is truncated before EOI.')
        if (bytes[scanPosition] !== 0xff) jpegCorrupt()
        const restartMarker = bytes[scanPosition + 1]
        if (restartMarker < 0xd0 || restartMarker > 0xd7) jpegCorrupt()
        scanPosition += 2
      }
      if (frame.components.length === 1 && scanComponents.length === 1) {
        const mcuColumns = Math.ceil(frame.width / 8)
        const mcuRows = Math.ceil(frame.height / 8)
        const totalMcus = mcuColumns * mcuRows
        for (let mcu = 0; mcu < totalMcus; mcu++) {
          if (restartInterval > 0 && mcu > 0 && mcu % restartInterval === 0) consumeRestartMarker()
          decodeBlock(0)
        }
      } else {
        const mcuColumns = Math.ceil(frame.width / (8 * frame.maxH))
        const mcuRows = Math.ceil(frame.height / (8 * frame.maxV))
        const totalMcus = mcuColumns * mcuRows
        for (let mcu = 0; mcu < totalMcus; mcu++) {
          if (restartInterval > 0 && mcu > 0 && mcu % restartInterval === 0) consumeRestartMarker()
          for (let scanIndex = 0; scanIndex < scanComponents.length; scanIndex++) {
            const blocks = scanComponents[scanIndex].component.h * scanComponents[scanIndex].component.v
            for (let block = 0; block < blocks; block++) decodeBlock(scanIndex)
          }
        }
      }
      bitBuffer = 0
      bitCount = 0
      while (scanPosition + 1 < length && bytes[scanPosition] === 0xff && bytes[scanPosition + 1] === 0xff) {
        scanPosition++
      }
      if (scanPosition >= length) throw new Error('Archived JPEG image is truncated before EOI.')
      if (bytes[scanPosition] !== 0xff) jpegCorrupt()
      const nextMarker = bytes[scanPosition + 1]
      if (nextMarker === 0xd9) {
        return { type: 'jpeg', width: frame.width, height: frame.height, orientation }
      }
      if (nextMarker !== 0x00 && nextMarker !== 0xff && nextMarker !== 0xd8) {
        throw new JpegUnsupportedModeError()
      }
      jpegCorrupt()
    }
    position = segmentEnd
  }
  throw new Error('Archived JPEG image is truncated before EOI.')
}

function pngRowPlans(
  width: number,
  height: number,
  bitDepth: number,
  colorType: number,
  interlace: number,
): DeflateImageRowPlan[] {
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4
  const bitsPerPixel = channels * bitDepth
  const rowBytesFor = (passWidth: number) => 1 + Math.ceil((passWidth * bitsPerPixel) / 8)
  if (interlace === 0) return [{ rows: height, rowBytes: rowBytesFor(width) }]
  const xStart = [0, 4, 0, 2, 0, 1, 0]
  const yStart = [0, 0, 4, 0, 2, 0, 1]
  const xStep = [8, 8, 4, 4, 2, 2, 1]
  const yStep = [8, 8, 8, 4, 4, 2, 2]
  const plans: DeflateImageRowPlan[] = []
  for (let pass = 0; pass < 7; pass++) {
    const passWidth = width > xStart[pass] ? Math.ceil((width - xStart[pass]) / xStep[pass]) : 0
    const passHeight = height > yStart[pass] ? Math.ceil((height - yStart[pass]) / yStep[pass]) : 0
    if (passWidth > 0 && passHeight > 0) {
      plans.push({ rows: passHeight, rowBytes: rowBytesFor(passWidth) })
    }
  }
  return plans
}

function inspectPng(bytes: Uint8Array): RasterPhotoMetadata {
  const length = bytes.length
  if (length < 8) throw new Error('Archived PNG image is corrupt or truncated.')
  for (let index = 0; index < pngSignature.length; index++) {
    if (bytes[index] !== pngSignature[index]) {
      throw new Error('Archived PNG image is corrupt or truncated.')
    }
  }
  let position = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let orientation: ExifOrientation = 1
  let orientationFound = false
  let seenIhdr = false
  let seenIend = false
  let seenPlte = false
  let seenIdat = false
  let idatClosed = false
  let idatTotal = 0
  const idatSegments: Array<{ start: number; end: number }> = []
  while (position < length) {
    if (position + 12 > length) throw new Error('Archived PNG image is truncated.')
    const chunkLength = u32be(bytes, position)
    if (chunkLength > 0x7fffffff) throw new Error('Archived PNG image has an invalid chunk length.')
    const typeStart = position + 4
    for (let index = 0; index < 4; index++) {
      const code = bytes[typeStart + index]
      const letter = (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)
      if (!letter) throw new Error('Archived PNG image is corrupt or truncated.')
    }
    const dataStart = position + 8
    const dataEnd = dataStart + chunkLength
    if (dataEnd + 4 > length) throw new Error('Archived PNG image is truncated.')
    const type = String.fromCharCode(
      bytes[typeStart],
      bytes[typeStart + 1],
      bytes[typeStart + 2],
      bytes[typeStart + 3],
    )
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
      // Reject animated PNGs before any decode/embedding/pixel allocation.
      throw new Error('Archived PNG image is animated and is not supported for placement export.')
    }
    const expectedCrc = u32be(bytes, dataEnd)
    if (crc32(bytes, typeStart, dataEnd) !== expectedCrc) {
      throw new Error('Archived PNG image has a corrupt chunk checksum.')
    }
    if (!seenIhdr) {
      if (type !== 'IHDR' || chunkLength !== 13) {
        throw new Error('Archived PNG image is corrupt or truncated.')
      }
      const rawWidth = u32be(bytes, dataStart)
      const rawHeight = u32be(bytes, dataStart + 4)
      const headerBitDepth = bytes[dataStart + 8]
      const headerColorType = bytes[dataStart + 9]
      const compression = bytes[dataStart + 10]
      const filter = bytes[dataStart + 11]
      const headerInterlace = bytes[dataStart + 12]
      if (rawWidth <= 0 || rawHeight <= 0) {
        throw new Error('Archived PNG image has invalid dimensions.')
      }
      const allowedDepths: Record<number, readonly number[]> = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      }
      if (
        !allowedDepths[headerColorType]?.includes(headerBitDepth) ||
        compression !== 0 ||
        filter !== 0 ||
        (headerInterlace !== 0 && headerInterlace !== 1)
      ) {
        throw new Error('Archived PNG image has an invalid IHDR header.')
      }
      // Enforce the placement raster budget from IHDR before any chunk pixel
      // processing or pdf-lib PNG decode/allocation.
      assertPlacementPhotoBudget(rawWidth, rawHeight)
      width = rawWidth
      height = rawHeight
      bitDepth = headerBitDepth
      colorType = headerColorType
      interlace = headerInterlace
      seenIhdr = true
    } else if (type === 'IHDR') {
      throw new Error('Archived PNG image has duplicate IHDR chunks.')
    } else if (type === 'PLTE') {
      if (seenPlte) throw new Error('Archived PNG image has duplicate PLTE chunks.')
      if (seenIdat) throw new Error('Archived PNG image has a PLTE chunk after IDAT.')
      if (colorType === 0 || colorType === 4) {
        throw new Error('Archived PNG image has a PLTE chunk for a grayscale image.')
      }
      if (chunkLength === 0 || chunkLength % 3 !== 0 || chunkLength > 768) {
        throw new Error('Archived PNG image has an invalid PLTE chunk.')
      }
      seenPlte = true
    } else if (type === 'eXIf') {
      if (seenIdat) idatClosed = true
      if (!orientationFound) {
        const parsed = pngExifOrientation(bytes, dataStart, chunkLength)
        if (parsed !== null) {
          orientation = parsed
          orientationFound = true
        }
      }
    } else if (type === 'IDAT') {
      if (idatClosed) throw new Error('Archived PNG image has non-contiguous IDAT chunks.')
      if (colorType === 3 && !seenPlte) throw new Error('Archived PNG image is missing its PLTE chunk.')
      seenIdat = true
      if (chunkLength > 0) {
        idatTotal += chunkLength
        idatSegments.push({ start: dataStart, end: dataEnd })
      }
    } else if (type === 'IEND') {
      if (chunkLength !== 0) throw new Error('Archived PNG image has an invalid IEND chunk.')
      if (dataEnd + 4 !== length) {
        throw new Error('Archived PNG image has trailing data after IEND.')
      }
      seenIend = true
      break
    } else {
      if (type[0] >= 'A' && type[0] <= 'Z') {
        throw new Error('Archived PNG image has an unsupported critical chunk.')
      }
      if (seenIdat) idatClosed = true
    }
    position = dataEnd + 4
  }
  if (!seenIhdr || idatTotal <= 0 || !seenIend || idatSegments.length === 0) {
    throw new Error('Archived PNG image is missing required image data.')
  }
  validatePngZlibImage(bytes, idatSegments, pngRowPlans(width, height, bitDepth, colorType, interlace))
  return { type: 'png', width, height, orientation }
}

const verifiedPhotos = new WeakMap<OrderArchivedPhoto, { metadata: RasterPhotoMetadata; bytes: Uint8Array }>()

export function inspectRasterPhoto(bytes: Uint8Array, type: 'png' | 'jpeg'): RasterPhotoMetadata {
  return type === 'jpeg' ? inspectJpeg(bytes) : inspectPng(bytes)
}

// Defensive invariant for placementPdf deterministic mode and direct
// options.photo callers: only bytes already verified by this pure inspector
// (or a metadata-branded result from decodeArchivedPhoto) may reach embedJpg /
// embedPng. Unsupported or corrupt images throw without embedding.
export function verifyPlacementPhoto(photo: OrderArchivedPhoto): RasterPhotoMetadata {
  const cached = verifiedPhotos.get(photo)
  if (
    cached &&
    cached.bytes === photo.bytes &&
    photo.type === cached.metadata.type &&
    photo.width === cached.metadata.width &&
    photo.height === cached.metadata.height &&
    photo.orientation === cached.metadata.orientation
  ) {
    return cached.metadata
  }
  const metadata = inspectRasterPhoto(photo.bytes, photo.type)
  if (
    metadata.type !== photo.type ||
    metadata.width !== photo.width ||
    metadata.height !== photo.height ||
    metadata.orientation !== photo.orientation
  ) {
    throw new Error('Archived photo metadata does not match the archived image bytes.')
  }
  return metadata
}

export function decodeArchivedPhoto(src: string | undefined): OrderArchivedPhoto | null {
  if (typeof src !== 'string') return null
  const match = archivedPhotoPattern.exec(src)
  if (!match) return null
  const kind = match[1]
  if (kind !== 'png' && kind !== 'jpeg') return null
  const atob = (globalThis as { atob?: (value: string) => string }).atob
  if (typeof atob !== 'function') return null
  let bytes: Uint8Array
  try {
    const binary = atob(match[2])
    if (binary.length === 0) return null
    bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  } catch {
    return null
  }
  // Valid-type archived PNG/JPEG bytes are validated structurally, budget
  // checked and (for baseline JPEG) entropy-decoded before returning.
  // Corruption throws and becomes a safe 409 export_failed at the route;
  // unsupported-but-bounded JPEG modes return null so only the raster
  // background is omitted deterministically without handing unproven bytes to
  // pdf-lib. Animated PNGs are rejected as corrupt/unsupported with an
  // Archived PNG error (409 export_failed).
  let metadata: RasterPhotoMetadata
  try {
    metadata = inspectRasterPhoto(bytes, kind)
  } catch (error) {
    if (kind === 'jpeg' && error instanceof JpegUnsupportedModeError) return null
    throw error
  }
  const photo: OrderArchivedPhoto = { bytes, ...metadata }
  verifiedPhotos.set(photo, { metadata: { ...metadata }, bytes })
  return photo
}
