import { constants as zlibConstants, deflateSync } from 'node:zlib'

let crcTable: Uint32Array | undefined

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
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

function u16be(value: number): Buffer {
  return Buffer.from([(value >>> 8) & 0xff, value & 0xff])
}

function u32be(value: number): Buffer {
  return Buffer.from([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
}

export function exifData(orientation: number, endian: 'little' | 'big' = 'little'): Buffer {
  const little = endian === 'little'
  const buffer = Buffer.alloc(26)
  if (little) {
    buffer[0] = 0x49
    buffer[1] = 0x49
    buffer.writeUInt16LE(42, 2)
    buffer.writeUInt32LE(8, 4)
    buffer.writeUInt16LE(1, 8)
    buffer.writeUInt16LE(0x0112, 10)
    buffer.writeUInt16LE(3, 12)
    buffer.writeUInt32LE(1, 14)
    buffer.writeUInt16LE(orientation, 18)
  } else {
    buffer[0] = 0x4d
    buffer[1] = 0x4d
    buffer.writeUInt16BE(42, 2)
    buffer.writeUInt32BE(8, 4)
    buffer.writeUInt16BE(1, 8)
    buffer.writeUInt16BE(0x0112, 10)
    buffer.writeUInt16BE(3, 12)
    buffer.writeUInt32BE(1, 14)
    buffer.writeUInt16BE(orientation, 18)
  }
  return buffer
}

function jpegSegment(marker: number, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from([0xff, marker]), u16be(payload.length + 2), payload])
}

export type HuffmanFixture = {
  counts: number[]
  symbols: number[]
}

export type JpegFixtureOptions = {
  width: number
  height: number
  orientation?: number
  endian?: 'little' | 'big'
  includeExif?: boolean
  exifPrefix?: Buffer
  scanData?: Buffer
  omitEoi?: boolean
  omitSos?: boolean
  omitSof?: boolean
  omitSofComponent?: boolean
  emptyScan?: boolean
  sofComponentCount?: number
  appendAfterEoi?: Buffer
  omitDqt?: boolean
  dqtPrecision?: number
  dqtTableId?: number
  dht?: {
    dc?: HuffmanFixture | null
    ac?: HuffmanFixture | null
  }
  restartInterval?: number
  omitRestartMarkers?: boolean
  corruptRestartMarker?: boolean
  progressive?: boolean
  partialScan?: boolean
  arithmetic?: boolean
}

const defaultHuffman: HuffmanFixture = { counts: [1], symbols: [0] }

function normalizedCounts(counts: number[]): number[] {
  return Array.from({ length: 16 }, (_, index) => counts[index] ?? 0)
}

function huffmanTablePayload(tableClass: 0 | 1, tableId: number, table: HuffmanFixture): Buffer {
  return Buffer.from([
    (tableClass << 4) | (tableId & 0x0f),
    ...normalizedCounts(table.counts),
    ...table.symbols,
  ])
}

class EntropyWriter {
  private readonly bytes: number[] = []
  private current = 0
  private bits = 0

  writeBit(bit: number): void {
    this.current = (this.current << 1) | (bit & 1)
    this.bits += 1
    if (this.bits === 8) {
      this.pushByte(this.current)
      this.current = 0
      this.bits = 0
    }
  }

  finishSegment(): Buffer {
    if (this.bits > 0) {
      const padding = 8 - this.bits
      for (let index = 0; index < padding; index += 1) this.writeBit(1)
    }
    return Buffer.from(this.bytes)
  }

  private pushByte(byte: number): void {
    this.bytes.push(byte)
    // JPEG byte stuffing inside entropy-coded segments.
    if (byte === 0xff) this.bytes.push(0x00)
  }
}

// Emits a genuinely baseline-sequential JPEG baseline stream: DQT, DHT,
// SOF0 with the requested raw dimensions/components (1x1 sampling), DRI when
// requested, SOS, Huffman-coded all-zero blocks for every MCU/component and EOI.
// This is small enough for large all-zero images and decodes in browsers.
export function makeJpeg(options: JpegFixtureOptions): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])]
  if (options.includeExif !== false && options.orientation !== undefined) {
    const payload = Buffer.concat([
      options.exifPrefix ?? Buffer.from('Exif\0\0', 'latin1'),
      exifData(options.orientation, options.endian ?? 'little'),
    ])
    parts.push(jpegSegment(0xe1, payload))
  }

  if (!options.omitDqt) {
    const precision = options.dqtPrecision ?? 0
    const tableId = options.dqtTableId ?? 0
    const tableBytes = 64 * (precision + 1)
    const payload = Buffer.alloc(1 + tableBytes, 1)
    payload[0] = ((precision << 4) | tableId) & 0xff
    parts.push(jpegSegment(0xdb, payload))
  }

  const components = options.sofComponentCount ?? 3
  const progressive = options.progressive === true
  if (!options.omitSof) {
    const componentSpecs =
      options.omitSofComponent || components < 1
        ? Buffer.alloc(0)
        : Buffer.concat(
            Array.from({ length: components }, (_, index) => Buffer.from([index + 1, 0x11, 0x00])),
          )
    const sofPayload = Buffer.concat([
      Buffer.from([8]),
      u16be(options.height),
      u16be(options.width),
      Buffer.from([options.omitSofComponent ? 0 : components]),
      componentSpecs,
    ])
    parts.push(jpegSegment(progressive ? 0xc2 : 0xc0, sofPayload))
  }

  const dcTable = options.dht === undefined || options.dht.dc === undefined ? defaultHuffman : options.dht.dc
  const acTable = options.dht === undefined || options.dht.ac === undefined ? defaultHuffman : options.dht.ac
  if (dcTable !== null || acTable !== null) {
    const tables: Buffer[] = []
    if (dcTable !== null) tables.push(huffmanTablePayload(0, 0, dcTable))
    if (acTable !== null) tables.push(huffmanTablePayload(1, 0, acTable))
    parts.push(jpegSegment(0xc4, Buffer.concat(tables)))
  }

  if (options.arithmetic) {
    parts.push(jpegSegment(0xcc, Buffer.from([0x00, 0x00])))
  }

  const restartInterval = options.restartInterval ?? 0
  if (restartInterval > 0) {
    parts.push(jpegSegment(0xdd, u16be(restartInterval)))
  }

  if (!options.omitSos) {
    const scanComponents = options.partialScan && components > 1 ? 1 : components
    const scanSpecs =
      components < 1
        ? Buffer.alloc(0)
        : Buffer.concat(Array.from({ length: scanComponents }, (_, index) => Buffer.from([index + 1, 0x00])))
    const sosPayload = Buffer.concat([Buffer.from([scanComponents]), scanSpecs, Buffer.from([0, 63, 0])])
    parts.push(jpegSegment(0xda, sosPayload))

    if (!options.emptyScan) {
      if (options.scanData !== undefined) {
        parts.push(options.scanData)
      } else {
        const mcuColumns = Math.max(1, Math.ceil(options.width / 8))
        const mcuRows = Math.max(1, Math.ceil(options.height / 8))
        const totalMcus = mcuColumns * mcuRows
        const blocksPerMcu = components > 0 ? components : 1
        let writer = new EntropyWriter()
        let restartIndex = 0
        for (let mcu = 0; mcu < totalMcus; mcu += 1) {
          if (restartInterval > 0 && mcu > 0 && mcu % restartInterval === 0) {
            parts.push(writer.finishSegment())
            if (!options.omitRestartMarkers) {
              const marker = options.corruptRestartMarker ? 0xd8 : 0xd0 + (restartIndex % 8)
              parts.push(Buffer.from([0xff, marker]))
              restartIndex += 1
            }
            writer = new EntropyWriter()
          }
          for (let block = 0; block < blocksPerMcu; block += 1) {
            // Minimal canonical tables: DC category 0 = bit 0, AC EOB = bit 0.
            writer.writeBit(0)
            writer.writeBit(0)
          }
        }
        parts.push(writer.finishSegment())
      }
    }
  }

  if (!options.omitEoi) parts.push(Buffer.from([0xff, 0xd9]))
  if (options.appendAfterEoi) parts.push(options.appendAfterEoi)
  return Buffer.concat(parts)
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, 'latin1')
  const crc = crc32(Buffer.concat([typeBytes, data]))
  return Buffer.concat([u32be(data.length), typeBytes, data, u32be(crc)])
}

export type PngDeflateMode = 'stored' | 'fixed' | 'dynamic'

export type PngFixtureOptions = {
  width: number
  height: number
  orientation?: number
  endian?: 'little' | 'big'
  exifPrefix?: Buffer
  headerOnly?: boolean
  omitIhdr?: boolean
  omitIdat?: boolean
  omitIend?: boolean
  emptyIdat?: boolean
  corruptCrc?: boolean
  corruptZlibHeader?: boolean
  corruptAdler?: boolean
  truncateBytes?: number
  trailingData?: Buffer
  eXIfAfterIdat?: boolean
  splitIdat?: number
  ancillaryText?: string
  plte?: boolean
  plteData?: Buffer
  plteAfterIdat?: boolean
  nonContiguousIdat?: boolean
  colorType?: number
  bitDepth?: number
  filterType?: number
  cycleFilters?: boolean
  interlace?: 0 | 1
  deflateMode?: PngDeflateMode
  extraOutputBytes?: number
  shortRows?: number
  compressedOverride?: Buffer
  trailingCompressedBytes?: Buffer
  compressedTruncate?: number
  apng?: {
    acTL?: boolean
    fcTL?: boolean
    fdAT?: boolean
    afterIdat?: boolean
    corruptCrc?: boolean
  }
}

export function zlibFirstDeflateBlockType(zlibBytes: Uint8Array): number | null {
  if (zlibBytes.length < 3) return null
  return (zlibBytes[2] >> 1) & 0x03
}

export function makePng(options: PngFixtureOptions): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const colorType = options.colorType ?? 2
  const bitDepth = options.bitDepth ?? 8
  const interlace = options.interlace ?? 0
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4
  const parts: Buffer[] = [signature]
  if (!options.omitIhdr) {
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(options.width, 0)
    ihdr.writeUInt32BE(options.height, 4)
    ihdr[8] = bitDepth
    ihdr[9] = colorType
    ihdr[10] = 0
    ihdr[11] = 0
    ihdr[12] = interlace
    parts.push(pngChunk('IHDR', ihdr))
  }
  const plteChunk =
    options.plteData !== undefined
      ? pngChunk('PLTE', options.plteData)
      : options.plte
        ? pngChunk('PLTE', Buffer.from([0, 0, 0, 255, 255, 255]))
        : undefined
  if (plteChunk && !options.plteAfterIdat) parts.push(plteChunk)
  if (options.ancillaryText !== undefined) {
    parts.push(pngChunk('tEXt', Buffer.from(`Comment\0${options.ancillaryText}`, 'latin1')))
  }
  const animation = options.apng
  const animationChunks: Buffer[] = []
  if (animation) {
    const corrupt = animation.corruptCrc === true
    const append = (type: string, data: Buffer) => {
      const chunk = pngChunk(type, data)
      if (corrupt) chunk[chunk.length - 1] ^= 0xff
      animationChunks.push(chunk)
    }
    if (animation.acTL) {
      const acTL = Buffer.alloc(8)
      acTL.writeUInt32BE(2, 0)
      acTL.writeUInt32BE(0, 4)
      append('acTL', acTL)
    }
    if (animation.fcTL) {
      const fcTL = Buffer.alloc(26)
      fcTL.writeUInt32BE(0, 0)
      fcTL.writeUInt32BE(options.width, 4)
      fcTL.writeUInt32BE(options.height, 8)
      fcTL.writeUInt32BE(0, 12)
      fcTL.writeUInt32BE(0, 16)
      fcTL.writeUInt16BE(1, 20)
      fcTL.writeUInt16BE(1, 22)
      fcTL[24] = 0
      fcTL[25] = 0
      append('fcTL', fcTL)
    }
    if (animation.fdAT) {
      const fdAT = Buffer.concat([u32be(1), Buffer.from([0x78, 0x9c])])
      append('fdAT', fdAT)
    }
  }
  const exifChunk =
    options.orientation === undefined
      ? undefined
      : pngChunk(
          'eXIf',
          Buffer.concat([
            options.exifPrefix ?? Buffer.alloc(0),
            exifData(options.orientation, options.endian ?? 'little'),
          ]),
        )
  const beforeIdat = animation && !animation.afterIdat ? animationChunks : []
  const afterIdat = animation && animation.afterIdat ? animationChunks : []
  if (exifChunk && !options.eXIfAfterIdat) parts.push(exifChunk)
  parts.push(...beforeIdat)
  if (!options.omitIdat) {
    let compressed: Buffer
    if (options.compressedOverride !== undefined) {
      compressed = Buffer.from(options.compressedOverride)
    } else if (options.headerOnly) {
      compressed = Buffer.from([0x78, 0x9c])
    } else {
      const bitsPerPixel = channels * bitDepth
      const rowBytesFor = (passWidth: number) => 1 + Math.ceil((passWidth * bitsPerPixel) / 8)
      const scanlines: Buffer[] = []
      let rowCounter = 0
      const filterForRow = () =>
        options.filterType !== undefined ? options.filterType : options.cycleFilters ? rowCounter % 5 : 0
      if (interlace === 0) {
        const count = Math.max(0, options.height - (options.shortRows ?? 0))
        for (let row = 0; row < count; row += 1) {
          scanlines.push(Buffer.from([filterForRow()]), Buffer.alloc(rowBytesFor(options.width) - 1))
          rowCounter += 1
        }
      } else {
        const xStart = [0, 4, 0, 2, 0, 1, 0]
        const yStart = [0, 0, 4, 0, 2, 0, 1]
        const xStep = [8, 8, 4, 4, 2, 2, 1]
        const yStep = [8, 8, 8, 4, 4, 2, 2]
        for (let pass = 0; pass < 7; pass += 1) {
          const passWidth =
            options.width > xStart[pass] ? Math.ceil((options.width - xStart[pass]) / xStep[pass]) : 0
          const passHeight =
            options.height > yStart[pass] ? Math.ceil((options.height - yStart[pass]) / yStep[pass]) : 0
          if (passWidth <= 0 || passHeight <= 0) continue
          const count = Math.max(0, passHeight - (options.shortRows ?? 0))
          for (let row = 0; row < count; row += 1) {
            scanlines.push(Buffer.from([filterForRow()]), Buffer.alloc(rowBytesFor(passWidth) - 1))
            rowCounter += 1
          }
        }
      }
      if (options.extraOutputBytes) {
        scanlines.push(Buffer.alloc(options.extraOutputBytes))
      }
      const raw = Buffer.concat(scanlines)
      if (options.emptyIdat) {
        compressed = Buffer.alloc(0)
      } else {
        const mode = options.deflateMode ?? 'dynamic'
        compressed =
          mode === 'stored'
            ? deflateSync(raw, { level: 0 })
            : mode === 'fixed'
              ? deflateSync(raw, { strategy: zlibConstants.Z_FIXED })
              : deflateSync(raw, { level: 9 })
      }
    }
    if (options.corruptZlibHeader) compressed = Buffer.from([0x00, 0x00, ...compressed.subarray(2)])
    if (options.corruptAdler && compressed.length >= 4) {
      compressed = Buffer.from(compressed)
      compressed[compressed.length - 1] ^= 0xff
    }
    if (options.compressedTruncate) {
      compressed = compressed.subarray(0, Math.max(0, compressed.length - options.compressedTruncate))
    }
    if (options.trailingCompressedBytes) {
      compressed = Buffer.concat([compressed, options.trailingCompressedBytes])
    }
    const desiredSplit = options.nonContiguousIdat
      ? Math.max(2, options.splitIdat ?? 2)
      : (options.splitIdat ?? 1)
    const splitCount = Math.max(1, Math.min(desiredSplit, Math.max(1, compressed.length)))
    const idatChunks: Buffer[] = []
    if (compressed.length === 0) {
      const chunk = pngChunk('IDAT', compressed)
      if (options.corruptCrc) chunk[chunk.length - 1] ^= 0xff
      idatChunks.push(chunk)
    } else {
      const chunkSize = Math.ceil(compressed.length / splitCount)
      for (let offset = 0; offset < compressed.length; offset += chunkSize) {
        const chunk = pngChunk('IDAT', compressed.subarray(offset, offset + chunkSize))
        if (options.corruptCrc) chunk[chunk.length - 1] ^= 0xff
        idatChunks.push(chunk)
      }
    }
    if (options.nonContiguousIdat && idatChunks.length > 1) {
      parts.push(idatChunks[0])
      parts.push(pngChunk('tEXt', Buffer.from('Between\0idat', 'latin1')))
      parts.push(...idatChunks.slice(1))
    } else {
      parts.push(...idatChunks)
    }
  }
  if (plteChunk && options.plteAfterIdat) parts.push(plteChunk)
  parts.push(...afterIdat)
  if (exifChunk && options.eXIfAfterIdat) parts.push(exifChunk)
  if (!options.omitIend) parts.push(pngChunk('IEND', Buffer.alloc(0)))
  if (options.trailingData) parts.push(options.trailingData)
  const output = Buffer.concat(parts)
  if (options.truncateBytes !== undefined) return output.subarray(0, options.truncateBytes)
  return output
}

function invalidFixedSymbolZlib(): Buffer {
  // BFINAL=1, BTYPE=01 fixed; fixed literal/length symbol 286 has code 198.
  const bits = [1, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0]
  const payload: number[] = []
  let current = 0
  let bitCount = 0
  for (const bit of bits) {
    current |= bit << bitCount
    bitCount += 1
    if (bitCount === 8) {
      payload.push(current)
      current = 0
      bitCount = 0
    }
  }
  if (bitCount > 0) payload.push(current)
  return Buffer.concat([Buffer.from([0x78, 0x9c, ...payload]), Buffer.alloc(4)])
}

export type InvalidStaticPngFixture = {
  label: string
  bytes: Buffer
  pattern: RegExp
}

export function invalidStaticPngFixtures(): InvalidStaticPngFixture[] {
  const width = 40
  const height = 20
  const oneRow = deflateSync(Buffer.alloc(1 + width * 3))
  return [
    {
      label: 'Sol-style incomplete one-row scanline stream',
      bytes: makePng({ width, height, compressedOverride: oneRow }),
      pattern: /incomplete or extra image data/,
    },
    {
      label: 'header-only zlib stream without image data',
      bytes: makePng({ width, height, compressedOverride: Buffer.from([0x78, 0x9c]) }),
      pattern: /truncated before compressed image data/,
    },
    {
      label: 'truncated zlib stream missing Adler trailer',
      bytes: makePng({ width, height, compressedTruncate: 4 }),
      pattern: /truncated before compressed image checksum/,
    },
    {
      label: 'bad Adler-32 checksum',
      bytes: makePng({ width, height, corruptAdler: true }),
      pattern: /invalid compressed image checksum/,
    },
    {
      label: 'invalid DEFLATE block type',
      bytes: makePng({
        width,
        height,
        compressedOverride: Buffer.concat([Buffer.from([0x78, 0x9c, 0x07]), Buffer.alloc(4)]),
      }),
      pattern: /invalid DEFLATE block type/,
    },
    {
      label: 'invalid fixed Huffman literal symbol 286',
      bytes: makePng({ width, height, compressedOverride: invalidFixedSymbolZlib() }),
      pattern: /invalid literal\/length symbol/,
    },
    {
      label: 'short scanline output missing a row',
      bytes: makePng({ width, height, shortRows: 1 }),
      pattern: /incomplete or extra image data/,
    },
    {
      label: 'short Adam7 interlaced scanline output',
      bytes: makePng({ width: 8, height: 8, interlace: 1, shortRows: 1 }),
      pattern: /incomplete or extra image data/,
    },
    {
      label: 'extra uncompressed output bytes',
      bytes: makePng({ width, height, extraOutputBytes: 4 }),
      pattern: /too much image data/,
    },
    {
      label: 'trailing compressed bytes after zlib trailer',
      bytes: makePng({ width, height, trailingCompressedBytes: Buffer.from([0]) }),
      pattern: /trailing data in compressed image stream/,
    },
    {
      label: 'invalid scanline row filter byte',
      bytes: makePng({ width, height, filterType: 5 }),
      pattern: /invalid scanline filter type/,
    },
    {
      label: 'palette PNG missing PLTE before IDAT',
      bytes: makePng({ width, height, colorType: 3, bitDepth: 8 }),
      pattern: /missing its PLTE chunk/,
    },
    {
      label: 'grayscale PNG with PLTE chunk',
      bytes: makePng({ width, height, colorType: 0, bitDepth: 8, plte: true }),
      pattern: /PLTE chunk for a grayscale image/,
    },
    {
      label: 'PLTE chunk after IDAT',
      bytes: makePng({ width, height, colorType: 2, plte: true, plteAfterIdat: true }),
      pattern: /PLTE chunk after IDAT/,
    },
    {
      label: 'invalid PLTE length',
      bytes: makePng({
        width,
        height,
        colorType: 2,
        plteData: Buffer.from([0, 0, 0, 0]),
      }),
      pattern: /invalid PLTE chunk/,
    },
    {
      label: 'non-contiguous IDAT chunks',
      bytes: makePng({ width, height, splitIdat: 2, nonContiguousIdat: true }),
      pattern: /non-contiguous IDAT chunks/,
    },
    {
      label: 'empty IDAT chunks only',
      bytes: makePng({ width, height, emptyIdat: true }),
      pattern: /missing required image data/,
    },
    {
      label: 'truncated PNG chunk inside IDAT',
      bytes: makePng({ width, height, truncateBytes: 40 }),
      pattern: /truncated/,
    },
  ]
}

export function photoDataUrl(bytes: Uint8Array, type: 'png' | 'jpeg' | 'webp' = 'png'): string {
  return `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}`
}
