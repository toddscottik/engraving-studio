import type { Measured } from '../geometry/geometry.ts'
import type { Surface } from '../geometry/surface.ts'
import { artworkSvg } from './output.ts'
import { placementPdf } from './placement.ts'
import {
  assertArchivedPhotoDimensions,
  decodeArchivedPhoto,
  maxPlacementPhotoDimension,
  maxPlacementPhotoPixels,
  type ExifOrientation,
  type OrderArchivedPhoto,
  type RasterPhotoMetadata,
} from './photo.ts'

// Pure order production generators shared by the service and tests. They take
// only verified millimetre geometry and the immutable archived surface: no
// finish/color claim, client payload or editor UI state is accepted.
export {
  decodeArchivedPhoto,
  maxPlacementPhotoDimension,
  maxPlacementPhotoPixels,
  type ExifOrientation,
  type OrderArchivedPhoto,
  type RasterPhotoMetadata,
}

export function orderArtworkSvg(measured: Measured[], surface: Surface): string {
  return artworkSvg(measured, surface)
}

export async function orderPlacementPdf(measured: Measured[], surface: Surface): Promise<Uint8Array> {
  const photo = surface.photo ? decodeArchivedPhoto(surface.photo.src) : null
  if (photo && surface.photo) {
    assertArchivedPhotoDimensions(photo, surface.photo.width, surface.photo.height)
  }
  return placementPdf(measured, surface, { deterministic: true, photo })
}
