import { ColorInput, SegmentedControl } from '@mantine/core'
import { Field } from '../../shared/Field'
import { FontPicker, type useFontLibrary } from './FontPicker'
import type { Layer, Measured } from '../../geometry/geometry'
import { colors } from '../../store'

type Props = {
  active: Measured
  library: ReturnType<typeof useFontLibrary>
  patch: (changes: Partial<Layer>) => void
}

export function ArtworkInspector({ active, library, patch }: Props) {
  const { layer: item, localBounds: sizeBeforeRotation } = active
  return (
    <div>
      {item.type === 'text' ? (
        <>
          <FontPicker layer={item} library={library} patch={patch} />
          <div className="fields">
            <Field label="Text size" min={1} max={60} value={item.size} change={(size) => patch({ size })} />
            <Field
              label="Letter spacing"
              min={-5}
              max={30}
              value={item.spacing}
              change={(spacing) => patch({ spacing })}
            />
          </div>
        </>
      ) : (
        <>
          <h2 className="asset-title">{item.name}</h2>
          <div className="fields">
            {sizeBeforeRotation &&
              (['width', 'height'] as const).map((axis) => {
                const size = sizeBeforeRotation[axis] / item.scale
                return (
                  size > 0 && (
                    <Field
                      key={axis}
                      label={axis === 'width' ? 'Width' : 'Height'}
                      commitOnBlur
                      min={size * 0.01}
                      max={size * 100}
                      value={size * item.scale}
                      change={(value) => patch({ scale: Math.min(100, value / size) })}
                    />
                  )
                )
              })}
            <Field
              label="Scale"
              min={1}
              max={10000}
              suffix="%"
              value={item.scale * 100}
              change={(scale) => patch({ scale: scale / 100 })}
            />
            {item.type === 'drawing' && (
              <Field
                label="Stroke width"
                min={0.1 * item.scale}
                max={8 * item.scale}
                value={item.pen * item.scale}
                change={(width) => patch({ pen: Math.min(8, Math.max(0.1, width / item.scale)) })}
              />
            )}
          </div>
          <p className="curve-help">Width and height scale together before rotation.</p>
        </>
      )}
      <div className="color-row">
        <ColorInput
          label="Color"
          format="hex"
          value={item.color}
          swatches={colors}
          swatchesPerRow={6}
          onChange={(color) => {
            if (/^#[0-9a-f]{6}$/i.test(color)) patch({ color })
          }}
        />
        <div className="swatches">
          {colors.map((color) => (
            <button
              key={color}
              aria-label={'Set color ' + color}
              aria-pressed={item.color.toUpperCase() === color}
              style={{ backgroundColor: color }}
              onClick={() => patch({ color })}
            />
          ))}
        </div>
      </div>
      {item.type === 'text' && (
        <>
          <h2>Text path</h2>
          <SegmentedControl
            fullWidth
            size="xs"
            value={item.curved ? item.direction : 'straight'}
            data={[
              { value: 'straight', label: 'Straight' },
              { value: 'up', label: 'Arch up' },
              { value: 'down', label: 'Arch down' },
            ]}
            onChange={(value) =>
              patch({ curved: value !== 'straight', direction: value === 'down' ? 'down' : 'up' })
            }
          />
          {item.curved ? (
            <div className="fields radius">
              <Field
                label="Curve radius"
                min={5}
                max={1000}
                value={item.radius}
                change={(radius) => patch({ radius })}
              />
              <p>A smaller radius makes a tighter curve.</p>
            </div>
          ) : (
            <p className="curve-help">Drag the line under the text to bend it.</p>
          )}
        </>
      )}
      <h2>Placement</h2>
      <div className="fields">
        <Field label="X position" value={item.x} change={(x) => patch({ x })} />
        <Field label="Y position" value={item.y} change={(y) => patch({ y })} />
      </div>
      <Field
        label="Rotation"
        suffix="°"
        min={-360}
        max={360}
        value={item.rotation}
        change={(rotation) => patch({ rotation })}
      />
    </div>
  )
}
