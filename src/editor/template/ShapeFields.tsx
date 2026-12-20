import { useState } from 'react'
import { NativeSelect } from '@mantine/core'
import type { Point } from '../../geometry/geometry'
import { areaSize, type Shape } from '../../geometry/surface'
import { Field } from '../../shared/Field'
import { moveCorner, updateSize, validShape } from '../../geometry/templateGeometry'

type ShapeChange = (next: Shape) => void
type CornerSelection = { index: number; select: (index: number) => void }

function CornerFields({
  shape,
  change,
  corner,
}: {
  shape: Shape
  change: ShapeChange
  corner: CornerSelection
}) {
  const [rejected, setRejected] = useState<Shape | null>(null)
  const point = shape.points[corner.index]
  function edit(axis: keyof Point, value: number) {
    const next = moveCorner(shape, corner.index, { ...point, [axis]: value })
    if (!validShape(next)) {
      setRejected(shape)
      return
    }
    setRejected(null)
    change(next)
  }
  return (
    <>
      <NativeSelect
        aria-label="Polygon corner"
        value={String(corner.index)}
        data={shape.points.map((_, i) => ({
          value: String(i),
          label: 'Corner ' + (i + 1) + ' of ' + shape.points.length,
        }))}
        onChange={(event) => corner.select(Number(event.currentTarget.value))}
      />
      <div className="fields">
        <Field label="Corner X" value={point.x} commitOnBlur change={(x) => edit('x', x)} />
        <Field label="Corner Y" value={point.y} commitOnBlur change={(y) => edit('y', y)} />
      </div>
      {rejected === shape && (
        <p role="alert" className="warning">
          Corner restored. Choose a position where corners stay separate and edges don’t cross.
        </p>
      )}
    </>
  )
}

export function ShapeFields({
  shape,
  change,
  exclusion = false,
  corner,
}: {
  shape: Shape
  change: ShapeChange
  exclusion?: boolean
  corner?: CornerSelection
}) {
  const size = areaSize(shape)
  const field = (label: string, key: keyof typeof size, min?: number) => (
    <Field
      label={exclusion ? 'Exclusion ' + label[0].toLowerCase() + label.slice(1) : label}
      min={min}
      value={size[key]}
      change={(n) => change(updateSize(shape, { [key]: n }))}
    />
  )
  return (
    <>
      {shape.kind === 'Polygon' ? (
        corner && <CornerFields key={corner.index} shape={shape} change={change} corner={corner} />
      ) : shape.kind === 'Circle' ? (
        field('Diameter', 'width', 0.01)
      ) : (
        <div className="fields">
          {field('Width', 'width', 0.01)}
          {field('Height', 'height', 0.01)}
        </div>
      )}
      <div className="fields">
        {field('Center X', 'x')}
        {field('Center Y', 'y')}
      </div>
    </>
  )
}
