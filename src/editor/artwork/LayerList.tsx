import { AlertCircle, ImagePlus, Pencil, Signature as Sign, Type, Upload, X } from 'lucide-react'
import type { Measured } from '../../geometry/geometry'
import { layerTitle } from './layers'

const toolIcons = { text: Type, drawing: Pencil, svg: ImagePlus }
type Props = {
  measured: Measured[]
  selected: string
  oversized?: ReadonlySet<string>
  select: (id: string) => void
  removeLayer: (id: string) => void
  addText: () => void
  startDrawing: () => void
  openSignature: () => void
  uploadSvg: () => void
}
export function LayerList({
  measured,
  selected,
  oversized,
  select,
  removeLayer,
  addText,
  startDrawing,
  openSignature,
  uploadSvg,
}: Props) {
  const actionList = [
    { icon: Type, label: 'Add text', action: addText },
    { icon: Pencil, label: 'Draw on item', action: startDrawing },
    { icon: Sign, label: 'Signature pad', action: openSignature },
    { icon: Upload, label: 'Upload SVG', action: uploadSvg },
  ]
  return (
    <>
      <h2>Artwork tools</h2>
      <div className="tools">
        {actionList.map(({ icon: Icon, label, action }) => (
          <button key={label} onClick={action}>
            <Icon />
            {label}
          </button>
        ))}
      </div>
      <div className="layer-heading">
        <h2>Layers</h2>
        <span>{measured.length}</span>
      </div>
      <div className="layers">
        {[...measured].reverse().map(({ layer, valid }) => {
          const Icon = layer.type === 'drawing' && layer.name === 'Signature' ? Sign : toolIcons[layer.type]
          return (
            <div className="layer" key={layer.id}>
              <button aria-pressed={layer.id === selected} onClick={() => select(layer.id)}>
                <Icon />
                <span>{layerTitle(layer)}</span>
                {!valid ? (
                  <AlertCircle className="warning" />
                ) : (
                  oversized?.has(layer.id) && (
                    <AlertCircle aria-label="Too large for one pass" className="warning" />
                  )
                )}
              </button>
              <button
                className="remove"
                aria-label={'Remove ' + layerTitle(layer)}
                title="Remove layer"
                onClick={() => removeLayer(layer.id)}
              >
                <X />
              </button>
            </div>
          )
        })}
      </div>
    </>
  )
}
