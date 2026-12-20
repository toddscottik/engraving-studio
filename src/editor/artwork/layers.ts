import template from '../../../references/chainring/template.json'
import { polar, type Layer, type Point } from '../../geometry/geometry'
import { centered } from './ink'
import { colors, useEditor } from '../../store'
import type { engravingArea } from '../../geometry/surface'

export const layerTitle = (layer: Layer) =>
  layer.type === 'text' ? layer.text || 'Empty caption' : layer.name

export function useLayers(area: ReturnType<typeof engravingArea>, onAdded: () => void) {
  const { design, selected, commit } = useEditor()
  const { layers, surface, sector } = design
  function patch(changes: Partial<Layer>) {
    const next = layers.map((layer) => (layer.id === selected ? ({ ...layer, ...changes } as Layer) : layer))
    commit({ ...design, layers: next })
  }
  function removeLayer(id: string) {
    let { markingField } = design
    if (markingField?.groups) {
      const groups = markingField.groups
        .map((ids) => ids.filter((value) => value !== id))
        .filter((ids) => ids.length)
      markingField = { ...markingField, groups: groups.length ? groups : undefined }
    }
    commit({ ...design, markingField, layers: layers.filter((l) => l.id !== id) })
  }
  function add(layer: Layer) {
    const current = useEditor.getState().design
    commit({ ...current, layers: [...current.layers, layer] }, layer.id)
    onAdded()
  }
  function placement() {
    return {
      ...(surface.boundary === undefined
        ? polar((sector.inner + sector.outer) / 2, sector.angle)
        : { x: area.bounds.center.x, y: area.bounds.center.y }),
      id: crypto.randomUUID(),
      rotation: 0,
      color: colors[0],
    }
  }
  function addText() {
    add({
      ...placement(),
      type: 'text',
      text: 'Your caption',
      size: 8,
      font: 'Inter',
      spacing: 0,
      curved: false,
      direction: 'up',
      radius: template.initialTextBaselineRadiusMm,
    })
  }

  function addDrawing(lines: Point[][], pen: number, name: 'Signature' | 'Freehand drawing') {
    const stroke = centered(lines)
    // Pad coordinates are local to the signature. Canvas strokes already have an item position.
    add({
      ...placement(),
      ...(name === 'Signature' ? { lines: stroke.lines } : stroke),
      type: 'drawing',
      pen,
      scale: 1,
      name,
    })
  }

  return { patch, removeLayer, add, placement, addText, addDrawing }
}
