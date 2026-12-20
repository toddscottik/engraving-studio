import type { Caption, Measured } from '../../geometry/geometry'

function BendGuide({
  layer,
  baseline,
  unit,
}: {
  layer: Caption
  baseline: NonNullable<Measured['baseline']>
  unit: number
}) {
  const half = Math.max(Math.abs(baseline.length) / 2, 14 * unit)
  const sign = layer.direction === 'up' ? 1 : -1
  const angle = Math.min(half / layer.radius, Math.PI - 0.001)
  const gap = baseline.descent + 8 * unit
  const radius = Math.max(layer.radius * 0.5, layer.radius - sign * gap)
  const x = layer.curved ? radius * Math.sin(angle) : half
  const y = layer.curved ? sign * radius * (1 - Math.cos(angle)) : 0
  const arc = `A${radius} ${radius} 0 ${angle > Math.PI / 2 ? 1 : 0} ${sign > 0 ? 1 : 0} ${x} ${y}`
  const line = `M${-x} ${y} ${layer.curved ? arc : 'H' + x}`
  return (
    <g data-handle="bend" transform={`translate(0 ${gap})`} stroke="#70c1ff" fill="#fff">
      <title>Drag the guide up or down to bend the text</title>
      <path d={line} fill="none" stroke="transparent" strokeWidth={12 * unit} />
      <path d={line} fill="none" strokeWidth={1.7 * unit} />
      {[-1, 1].map((side) => (
        <circle key={side} cx={side * x} cy={y} r={2.6 * unit} strokeWidth={1.4 * unit} />
      ))}
      <circle r={5 * unit} stroke="#2387d4" strokeWidth={2 * unit} />
      {/* Extend the touch target below the guide, keeping its top flush with the visible handle. */}
      <circle cy={6 * unit} r={12 * unit} fill="transparent" stroke="none" />
    </g>
  )
}

function resizeCursor(rotation: number, corner: number) {
  const diagonal = corner === 0 || corner === 3 ? 0 : 2
  return ['nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize'][
    (Math.round(rotation / 45) + diagonal + 8) % 4
  ]
}

export function SelectionHandles({ measured, unit }: { measured: Measured; unit: number }) {
  const { localBounds: box, layer, baseline } = measured
  if (!box) return null
  // Fixed screen padding leaves room to grab tiny marks without shifting
  // the opposite handle as thin artwork grows.
  const gap = (baseline ? 5 : 10) * unit
  const top = box.top - gap
  return (
    <g data-layer={layer.id} transform={`translate(${layer.x} ${layer.y}) rotate(${layer.rotation})`}>
      <rect
        x={box.left - gap}
        y={top}
        width={box.width + 2 * gap}
        height={box.height + 2 * gap}
        stroke={baseline ? 'none' : '#6ebaff'}
        strokeWidth={unit}
        fill="transparent"
      />
      {layer.type !== 'text' &&
        [box.left - gap, box.right + gap, box.left - gap, box.right + gap].map((x, i) => (
          <g
            key={i}
            data-handle="resize"
            data-corner={i}
            style={{ cursor: resizeCursor(layer.rotation, i) }}
            transform={`translate(${x} ${i < 2 ? top : box.bottom + gap}) scale(${unit})`}
          >
            <title>Drag to resize proportionally</title>
            <circle r="10" fill="transparent" />
            <rect
              x="-4"
              y="-4"
              width="8"
              height="8"
              rx="1.5"
              fill="#fff"
              stroke="#246aa3"
              strokeWidth="1.5"
            />
          </g>
        ))}
      <path d={`M${box.center.x} ${top}v${-20 * unit}`} stroke="#6ebaff" strokeWidth={unit} />
      <g data-handle="rotate" transform={`translate(${box.center.x} ${top - 22 * unit}) scale(${unit})`}>
        <title>Drag to rotate</title>
        <circle r="17" fill="transparent" />
        <circle r="11.5" fill="#fff" stroke="#246aa3" strokeWidth="1.5" />
        <path
          d="M5 -1a5 5 0 1 0-1 4M5 -5v4H1"
          fill="none"
          stroke="#155c97"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      {layer.type === 'text' && baseline && <BendGuide layer={layer} baseline={baseline} unit={unit} />}
    </g>
  )
}
