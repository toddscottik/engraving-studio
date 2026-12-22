import { create } from 'zustand'
import template from '../references/chainring/template.json'
import type { Layer, Sector } from './geometry/geometry'
import { exampleSurface, type Surface } from './geometry/surface'
import type { MarkingField } from './editor/machine/machine'
import type { Guide } from './geometry/alignment'

const { proposedArea: area, initialTextBaselineRadiusMm: radius } = template
const { start, end } = area.clockwiseDegreesFromTwelve
export const initialSector: Sector = {
  inner: area.innerRadiusMm,
  outer: area.outerRadiusMm,
  angle: (start + end) / 2,
  sweep: end - start,
}
export const colors = ['#F8F9FA', '#A9B4C0', '#E6B46F', '#F58F74', '#73D7C6', '#76AFFF']
export type Design = {
  layers: Layer[]
  sector: Sector
  surface: Surface
  markingField?: MarkingField
  guides?: Guide[]
}
const sample: Design = {
  surface: exampleSurface,
  sector: initialSector,
  layers: [
    {
      id: 'caption',
      type: 'text',
      text: 'ALPINE CLUB',
      color: colors[0],
      x: 0,
      y: -radius + 3,
      size: 10,
      font: 'Inter',
      spacing: 0,
      curved: false,
      direction: 'up',
      radius,
      rotation: 0,
    },
  ],
}

type Editor = {
  design: Design
  selected: string
  past: Design[]
  future: Design[]
  select: (id: string) => void
  commit: (next: Design, selected?: string) => void
  replace: (next: Design, selected?: string) => void
  undo: () => void
  redo: () => void
}
function selection(design: Design, id: string) {
  return design.layers.some((layer) => layer.id === id) ? id : (design.layers.at(-1)?.id ?? '')
}
export const useEditor = create<Editor>((set) => ({
  design: sample,
  selected: 'caption',
  past: [],
  future: [],
  select: (selected) => set({ selected }),
  commit: (design, selected) =>
    set((state) => ({
      past: [...state.past.slice(-49), state.design],
      future: [],
      design,
      selected: selection(design, selected ?? state.selected),
    })),
  // Merchant document boundaries start a new undo/redo history so an older
  // design cannot be restored without the metadata or file that came with it.
  // Personal document replacements use commit and stay undoable.
  replace: (design, selected) =>
    set({
      past: [],
      future: [],
      design,
      selected: selection(design, selected ?? ''),
    }),
  undo: () =>
    set((state) => {
      const design = state.past.at(-1)
      if (!design) return state
      return {
        design,
        selected: selection(design, state.selected),
        past: state.past.slice(0, -1),
        future: [...state.future, state.design],
      }
    }),
  redo: () =>
    set((state) => {
      const design = state.future.at(-1)
      if (!design) return state
      return {
        design,
        selected: selection(design, state.selected),
        past: [...state.past, state.design],
        future: state.future.slice(0, -1),
      }
    }),
}))
