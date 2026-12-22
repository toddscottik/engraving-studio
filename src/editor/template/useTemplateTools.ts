import { useRef, useState } from 'react'
import { polar, toPhoto, type Point, type Sector } from '../../geometry/geometry'
import {
  areaSize,
  exampleSurface,
  frame,
  reproject,
  sizedShape,
  type Shape,
  type Surface,
} from '../../geometry/surface'
import { initialSector, useEditor } from '../../store'
import { photoSize } from '../../project/files'
import { updateSize, validShape } from '../../geometry/templateGeometry'
import { useTemplateDrag, withShape, type Draft } from './useTemplateDrag'

async function loadPhoto(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw Error()
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  return { src, name: file.name, ...(await photoSize(src)) }
}

export function useTemplateTools(
  closeDrawer: () => void,
  showTemplate: () => void,
  onNewDesign: () => void = () => {},
  merchantActive: () => boolean = () => false,
) {
  const { design, commit, replace } = useEditor()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [method, setMethod] = useState<'Distance' | 'Diameter'>('Distance')
  const [mm, setMm] = useState<string | number>('')
  const [selection, setSelection] = useState({ region: -1, corner: 0 })
  const [pendingCount, setPendingCount] = useState(0)
  function select(region: number, corner?: number) {
    setSelection((previous) => ({
      region,
      corner: corner ?? (previous.region === region ? previous.corner : 0),
    }))
  }
  const upload = useRef<HTMLInputElement>(null)
  const gesture = useTemplateDrag({ design, commit, draft, setDraft, setError, select, finishPoints })
  const { surface, sector } = gesture.preview ?? design
  const { boundary, exclusions } = surface
  const view = frame(surface)
  const active = selection.region < exclusions.length ? selection.region : -1
  const selectedShape = active < 0 ? boundary : exclusions[active]
  const corner =
    selectedShape?.kind === 'Polygon'
      ? {
          index: Math.min(selection.corner, selectedShape.points.length - 1),
          select: (index: number) => select(active, index),
        }
      : undefined

  function cancel() {
    gesture.reset()
    setError('')
    setDraft(null)
  }
  function resetForSurface(next: Surface) {
    cancel()
    setSelection({ region: -1, corner: 0 })
    setMethod(next.reference?.pixels.length === 4 ? 'Diameter' : 'Distance')
    setMm(next.reference?.mm ?? '')
  }
  function change(patch: Partial<Surface>) {
    commit({ ...design, surface: { ...surface, ...patch } })
    cancel()
  }

  async function load(file: File) {
    showTemplate()
    setPendingCount((count) => count + 1)
    try {
      const photo = await loadPhoto(file)
      if (useEditor.getState().design !== design) {
        setError('The design changed while opening this photo. Open it again to replace your edits.')
        return
      }
      const next = { ...exampleSurface, photo, boundary: null }
      const replacement = { layers: [], surface: next, sector: initialSector }
      // A merchant document starts a new history; personal replacement stays undoable.
      if (merchantActive()) replace(replacement)
      else commit(replacement)
      resetForSurface(next)
      onNewDesign()
    } catch {
      setError('Open a valid PNG, JPEG or WebP photo.')
    } finally {
      setPendingCount((count) => Math.max(0, count - 1))
    }
  }

  function restoreExample() {
    const design = { surface: exampleSurface, sector: initialSector, layers: [] }
    if (merchantActive()) replace(design)
    else commit(design)
    resetForSurface(exampleSurface)
    onNewDesign()
  }

  function start(mode: Draft['mode'], exclusion?: number) {
    setDraft({ mode, points: [], exclusion })
    setError('')
    closeDrawer()
  }

  function back() {
    if (!draft) return
    setDraft({ ...draft, points: draft.points.slice(0, -1) })
    setError('')
  }

  function chooseMethod(value: string) {
    if (value !== 'Distance' && value !== 'Diameter') return
    setMethod(value)
    setMm('')
  }

  const drawingPolygon = draft?.mode === 'Polygon' && draft.exclusion === undefined
  const selectedKind = drawingPolygon ? 'Polygon' : boundary === undefined ? 'Ring sector' : boundary?.kind
  function selectShape(kind: Shape['kind'] | 'Ring sector') {
    select(-1)
    if (kind === selectedKind) return
    if (kind === 'Ring sector') return change({ boundary: undefined })
    if (kind === 'Polygon') return start('Polygon')
    const size = boundary && areaSize(boundary)
    const center =
      boundary === undefined
        ? polar((sector.inner + sector.outer) / 2, sector.angle)
        : { x: view.offset.x + view.width / 2, y: view.offset.y + view.height / 2 }
    const width = size?.width ?? Math.min(view.width * 0.5, 75)
    const height = size?.height ?? Math.min(view.height * 0.3, 20)
    const bounds = { x: size?.x ?? center.x, y: size?.y ?? center.y, width, height }
    if (kind === 'Circle') bounds.width = Math.min(width, height)
    change({ boundary: sizedShape(kind, bounds) })
  }

  function changeSector(patch: Partial<Sector>) {
    commit({ ...design, sector: { ...sector, ...patch } })
  }

  function removeExclusion(index: number) {
    select(-1)
    change({ exclusions: exclusions.filter((_, i) => i !== index) })
  }

  function changeExclusion(index: number, shape: Shape) {
    commit(withShape(design, index, shape))
  }

  function centerOnReference(index: number) {
    const shape = exclusions[index]
    const points = view.points
    if (!points.length) return
    const box = areaSize(shape)
    const distance = (p: Point) => Math.hypot(box.x - p.x, box.y - p.y)
    const nearest = points.reduce((a, b) => (distance(a) <= distance(b) ? a : b))
    changeExclusion(index, updateSize(shape, nearest))
  }

  function finishPoints(current: Draft) {
    const { mode, points, exclusion } = current
    try {
      if (mode === 'Distance' || mode === 'Diameter') {
        const pixels = points.map((p) => {
          const [x, y] = toPhoto(p, view.calibration)
          return { x, y }
        })
        const next = reproject(surface, { pixels, mm: Number(mm) })
        commit({
          ...design,
          surface: next.surface,
          layers: design.layers.map((l) => ({ ...l, ...next.project(l) })),
        })
      } else if (mode === 'Polygon') {
        const shape = { kind: mode, points }
        if (!validShape(shape)) throw Error('Draw a polygon without crossing edges.')
        commit(withShape(design, exclusion ?? -1, shape))
        select(exclusion ?? -1, 0)
      }
      cancel()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check the points.')
    }
  }

  const open = () => upload.current?.click()
  return {
    cancel,
    resetForSurface,
    pending: pendingCount > 0,
    photo: { upload, load, open },
    toolbar: {
      draft,
      surface,
      error,
      open,
      restoreExample,
      back,
      cancel,
      apply: () => {
        if (draft) finishPoints(draft)
      },
    },
    canvas: {
      surface,
      sector,
      draft,
      gesture,
      active,
      corner,
      finishPolygon: () => {
        if (draft?.mode === 'Polygon' && draft.points.length >= 3) finishPoints(draft)
      },
    },
    inspector: {
      surface,
      sector,
      view,
      draft,
      active,
      corner,
      select,
      start,
      method,
      chooseMethod,
      mm,
      setMm,
      drawingPolygon,
      selectedKind,
      selectShape,
      changeSector,
      resetSector: () => commit({ ...design, sector: initialSector }),
      changeBoundary: (boundary: Shape) => change({ boundary }),
      changeClearance: (clearance: number) => change({ clearance }),
      changeExclusion,
      removeExclusion,
      centerOnReference,
    },
  }
}

export type TemplateTools = ReturnType<typeof useTemplateTools>
