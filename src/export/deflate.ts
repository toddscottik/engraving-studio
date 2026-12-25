// Pure, bounded RFC1950/1951 validation for archived PNG image streams. It
// streams decompressed bytes through Adler-32 and row/filter checks without
// retaining the full image or allocating pixel buffers.

export type DeflateImageRowPlan = {
  rows: number
  rowBytes: number
}

type HuffmanTable = {
  maxBits: number
  firstCode: Int32Array
  maxCode: Int32Array
  firstIndex: Int32Array
  symbols: Uint16Array
}

type PngSegment = { start: number; end: number }

function pngError(detail: string): never {
  throw new Error(`Archived PNG image ${detail}`)
}

function buildHuffmanTable(lengths: Uint8Array): HuffmanTable {
  const counts = new Uint16Array(16)
  let maxBits = 0
  let total = 0
  for (let symbol = 0; symbol < lengths.length; symbol++) {
    const length = lengths[symbol]
    if (length > 15) pngError('has an invalid Huffman code length.')
    if (length > 0) {
      counts[length]++
      total++
      if (length > maxBits) maxBits = length
    }
  }
  const firstCode = new Int32Array(16)
  const maxCode = new Int32Array(16).fill(-1)
  const firstIndex = new Int32Array(16)
  const symbols = new Uint16Array(total)
  let code = 0
  let index = 0
  for (let bits = 1; bits <= 15; bits++) {
    const count = counts[bits]
    if (code + count > 1 << bits) pngError('has an invalid Huffman table.')
    firstCode[bits] = code
    firstIndex[bits] = index
    maxCode[bits] = count > 0 ? code + count - 1 : -1
    if (count > 0) {
      for (let symbol = 0; symbol < lengths.length; symbol++) {
        if (lengths[symbol] === bits) symbols[index++] = symbol
      }
    }
    code = (code + count) << 1
  }
  return { maxBits, firstCode, maxCode, firstIndex, symbols }
}

let fixedLiteralTable: HuffmanTable | undefined
let fixedDistanceTable: HuffmanTable | undefined

function fixedHuffmanTables(): { literal: HuffmanTable; distance: HuffmanTable } {
  if (!fixedLiteralTable || !fixedDistanceTable) {
    const literalLengths = new Uint8Array(288)
    for (let symbol = 0; symbol <= 143; symbol++) literalLengths[symbol] = 8
    for (let symbol = 144; symbol <= 255; symbol++) literalLengths[symbol] = 9
    for (let symbol = 256; symbol <= 279; symbol++) literalLengths[symbol] = 7
    for (let symbol = 280; symbol <= 287; symbol++) literalLengths[symbol] = 8
    const distanceLengths = new Uint8Array(32).fill(5)
    fixedLiteralTable = buildHuffmanTable(literalLengths)
    fixedDistanceTable = buildHuffmanTable(distanceLengths)
  }
  return { literal: fixedLiteralTable, distance: fixedDistanceTable }
}

const codeLengthOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15] as const
const lengthBase = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195,
  227, 258,
] as const
const lengthExtra = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
] as const
const distanceBase = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097,
  6145, 8193, 12289, 16385, 24577,
] as const
const distanceExtra = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
] as const
const adlerModulus = 65521
const windowSize = 32768

export function validatePngZlibImage(
  bytes: Uint8Array,
  segments: readonly PngSegment[],
  rowPlans: readonly DeflateImageRowPlan[],
): void {
  if (segments.length === 0 || rowPlans.length === 0) pngError('has invalid compressed image data.')
  let expectedTotal = 0
  for (const plan of rowPlans) {
    if (
      !Number.isInteger(plan.rows) ||
      !Number.isInteger(plan.rowBytes) ||
      plan.rows <= 0 ||
      plan.rowBytes < 1
    ) {
      pngError('has invalid image dimensions.')
    }
    expectedTotal += plan.rows * plan.rowBytes
    if (!Number.isSafeInteger(expectedTotal)) pngError('has invalid image dimensions.')
  }

  let segmentIndex = 0
  let segmentPosition = segments[0].start
  const skipExhaustedSegments = (): void => {
    while (segmentIndex < segments.length && segmentPosition >= segments[segmentIndex].end) {
      segmentIndex++
      if (segmentIndex < segments.length) segmentPosition = segments[segmentIndex].start
    }
  }
  const nextSourceByte = (): number | null => {
    skipExhaustedSegments()
    if (segmentIndex >= segments.length) return null
    if (segmentPosition < 0 || segmentPosition >= bytes.length) {
      pngError('has invalid compressed image data.')
    }
    return bytes[segmentPosition++]
  }

  const cmf = nextSourceByte()
  const flg = nextSourceByte()
  if (cmf === null || flg === null) pngError('has invalid compressed image data.')
  if ((cmf & 0x0f) !== 8 || cmf >> 4 > 7 || ((cmf << 8) + flg) % 31 !== 0 || (flg & 0x20) !== 0) {
    pngError('has invalid compressed image data.')
  }

  let bitByte = 0
  let bitCount = 0
  const readBit = (): number => {
    if (bitCount === 0) {
      const value = nextSourceByte()
      if (value === null) pngError('is truncated before compressed image data ends.')
      bitByte = value
      bitCount = 8
    }
    const bit = bitByte & 1
    bitByte >>>= 1
    bitCount--
    return bit
  }
  const readBits = (count: number): number => {
    let value = 0
    for (let index = 0; index < count; index++) value |= readBit() << index
    return value >>> 0
  }
  const alignToByte = (): void => {
    bitByte = 0
    bitCount = 0
  }

  const window = new Uint8Array(windowSize)
  let windowPosition = 0
  let totalOut = 0
  let adlerA = 1
  let adlerB = 0
  let planIndex = 0
  let rowInPlan = 0
  let columnInRow = 0
  let currentRows = rowPlans[0].rows
  let currentRowBytes = rowPlans[0].rowBytes

  const emitByte = (value: number): void => {
    if (totalOut >= expectedTotal) pngError('has too much image data.')
    if (columnInRow === 0 && value > 4) pngError('has an invalid scanline filter type.')
    adlerA += value
    if (adlerA >= adlerModulus) adlerA -= adlerModulus
    adlerB += adlerA
    if (adlerB >= adlerModulus) adlerB -= adlerModulus
    totalOut++
    window[windowPosition] = value
    windowPosition = (windowPosition + 1) & (windowSize - 1)
    columnInRow++
    if (columnInRow === currentRowBytes) {
      columnInRow = 0
      rowInPlan++
      if (rowInPlan === currentRows) {
        rowInPlan = 0
        planIndex++
        if (planIndex < rowPlans.length) {
          currentRows = rowPlans[planIndex].rows
          currentRowBytes = rowPlans[planIndex].rowBytes
        } else {
          currentRows = 0
          currentRowBytes = 0
        }
      }
    }
  }

  const decodeHuffman = (table: HuffmanTable): number => {
    let code = 0
    for (let bits = 1; bits <= table.maxBits; bits++) {
      code = (code << 1) | readBit()
      if (table.maxCode[bits] >= 0 && code >= table.firstCode[bits] && code <= table.maxCode[bits]) {
        const symbolIndex = table.firstIndex[bits] + code - table.firstCode[bits]
        if (symbolIndex < 0 || symbolIndex >= table.symbols.length) {
          pngError('has an invalid Huffman code.')
        }
        return table.symbols[symbolIndex]
      }
    }
    pngError('has an invalid Huffman code.')
  }

  const copyMatch = (length: number, distance: number): void => {
    if (distance < 1 || distance > windowSize || distance > totalOut) {
      pngError('has an invalid distance reference.')
    }
    if (length > expectedTotal - totalOut) pngError('has too much image data.')
    for (let index = 0; index < length; index++) {
      const value = window[(windowPosition - distance) & (windowSize - 1)]
      emitByte(value)
    }
  }

  const readDynamicTables = (): { literal: HuffmanTable; distance: HuffmanTable } => {
    const literalCount = readBits(5) + 257
    const distanceCount = readBits(5) + 1
    const codeLengthCount = readBits(4) + 4
    const codeLengthLengths = new Uint8Array(19)
    for (let index = 0; index < codeLengthCount; index++) {
      codeLengthLengths[codeLengthOrder[index]] = readBits(3)
    }
    const codeLengthTable = buildHuffmanTable(codeLengthLengths)
    const totalLengths = literalCount + distanceCount
    const lengths = new Uint8Array(totalLengths)
    let index = 0
    while (index < totalLengths) {
      const symbol = decodeHuffman(codeLengthTable)
      if (symbol < 16) {
        lengths[index++] = symbol
      } else if (symbol === 16) {
        if (index === 0) pngError('has an invalid repeated Huffman code length.')
        const repeat = readBits(2) + 3
        if (repeat > totalLengths - index) pngError('has an invalid repeated Huffman code length.')
        const previous = lengths[index - 1]
        for (let count = 0; count < repeat; count++) lengths[index++] = previous
      } else if (symbol === 17) {
        const repeat = readBits(3) + 3
        if (repeat > totalLengths - index) pngError('has an invalid repeated Huffman code length.')
        index += repeat
      } else if (symbol === 18) {
        const repeat = readBits(7) + 11
        if (repeat > totalLengths - index) pngError('has an invalid repeated Huffman code length.')
        index += repeat
      } else {
        pngError('has an invalid code length symbol.')
      }
    }
    const literalLengths = lengths.slice(0, literalCount)
    const distanceLengths = lengths.slice(literalCount)
    if (literalLengths[256] === 0) pngError('has no end-of-block Huffman code.')
    return {
      literal: buildHuffmanTable(literalLengths),
      distance: buildHuffmanTable(distanceLengths),
    }
  }

  const decodeHuffmanBlock = (literal: HuffmanTable, distance: HuffmanTable): void => {
    while (true) {
      const symbol = decodeHuffman(literal)
      if (symbol < 256) {
        emitByte(symbol)
      } else if (symbol === 256) {
        return
      } else if (symbol <= 285) {
        const lengthCode = symbol - 257
        const matchLength = lengthBase[lengthCode] + readBits(lengthExtra[lengthCode])
        const distanceSymbol = decodeHuffman(distance)
        if (distanceSymbol > 29) pngError('has an invalid distance code.')
        const matchDistance = distanceBase[distanceSymbol] + readBits(distanceExtra[distanceSymbol])
        copyMatch(matchLength, matchDistance)
      } else {
        pngError('has an invalid literal/length symbol.')
      }
    }
  }

  let finalBlock = false
  while (!finalBlock) {
    finalBlock = readBit() === 1
    const blockType = readBits(2)
    if (blockType === 0) {
      alignToByte()
      const lengthLow = nextSourceByte()
      const lengthHigh = nextSourceByte()
      const inverseLow = nextSourceByte()
      const inverseHigh = nextSourceByte()
      if (lengthLow === null || lengthHigh === null || inverseLow === null || inverseHigh === null) {
        pngError('is truncated before compressed image data ends.')
      }
      const storedLength = lengthLow | (lengthHigh << 8)
      const inverseLength = inverseLow | (inverseHigh << 8)
      if ((storedLength ^ 0xffff) !== inverseLength) {
        pngError('has an invalid stored DEFLATE block length.')
      }
      if (storedLength > expectedTotal - totalOut) pngError('has too much image data.')
      for (let index = 0; index < storedLength; index++) {
        const value = nextSourceByte()
        if (value === null) pngError('is truncated before compressed image data ends.')
        emitByte(value)
      }
    } else if (blockType === 1) {
      const tables = fixedHuffmanTables()
      decodeHuffmanBlock(tables.literal, tables.distance)
    } else if (blockType === 2) {
      const tables = readDynamicTables()
      decodeHuffmanBlock(tables.literal, tables.distance)
    } else {
      pngError('has an invalid DEFLATE block type.')
    }
  }
  if (totalOut !== expectedTotal) pngError('has incomplete or extra image data.')
  alignToByte()
  const adler0 = nextSourceByte()
  const adler1 = nextSourceByte()
  const adler2 = nextSourceByte()
  const adler3 = nextSourceByte()
  if (adler0 === null || adler1 === null || adler2 === null || adler3 === null) {
    pngError('is truncated before compressed image checksum.')
  }
  const expectedAdler = ((adler0 << 24) | (adler1 << 16) | (adler2 << 8) | adler3) >>> 0
  const actualAdler = ((adlerB << 16) | adlerA) >>> 0
  if (expectedAdler !== actualAdler) pngError('has an invalid compressed image checksum.')
  if (nextSourceByte() !== null) pngError('has trailing data in compressed image stream.')
}
