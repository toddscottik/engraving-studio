import { useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { Button, Modal, Slider } from '@mantine/core'
import { penPath } from '../../geometry/geometry'
import type { Point } from '../../geometry/geometry'

export function pointer(event: PointerEvent<SVGSVGElement>): Point {
  const inverse = event.currentTarget.getScreenCTM()!.inverse()
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse)
  return { x, y }
}

export function centered(lines: Point[][]) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const line of lines)
    for (const p of line) {
      left = Math.min(left, p.x)
      right = Math.max(right, p.x)
      top = Math.min(top, p.y)
      bottom = Math.max(bottom, p.y)
    }
  const x = (left + right) / 2,
    y = (top + bottom) / 2
  return { x, y, lines: lines.map((line) => line.map((p) => ({ x: p.x - x, y: p.y - y }))) }
}

export function usePen() {
  const [lines, setLines] = useState<Point[][]>([])
  const active = useRef<number | null>(null)
  function start(e: PointerEvent<SVGSVGElement>) {
    if (e.button !== 0 || active.current !== null) return
    active.current = e.pointerId
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = pointer(e)
    setLines((old) => [...old, [p]])
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (active.current !== e.pointerId) return
    const p = pointer(e)
    setLines((old) => [...old.slice(0, -1), [...old.at(-1)!, p]])
  }
  function stop() {
    active.current = null
  }
  return {
    lines,
    clear: () => {
      stop()
      setLines([])
    },
    undo: () => setLines((old) => old.slice(0, -1)),
    events: { onPointerDown: start, onPointerMove: move, onLostPointerCapture: stop },
  }
}

export function Signature({
  close,
  place,
}: {
  close: () => void
  place: (lines: Point[][], width: number) => void
}) {
  const pen = usePen()
  const [width, setWidth] = useState(0.4)
  return (
    <Modal opened onClose={close} title="Signature pad" centered>
      <div className="pen-width">
        <span>Stroke width</span>
        <Slider
          flex={1}
          min={0.1}
          max={2}
          step={0.05}
          value={width}
          onChange={setWidth}
          thumbLabel="Signature stroke width"
          label={null}
        />
        <output>{width.toFixed(2)} mm</output>
      </div>
      <svg className="pad" aria-label="Signature pad" viewBox="-25 -10 50 20" {...pen.events}>
        <path d="M-23 5 H23" stroke="#bcc6ce" strokeWidth=".1" strokeDasharray=".5 .5" />
        {pen.lines.map((line, i) => (
          <path key={i} d={penPath(line, width)} />
        ))}
      </svg>
      <div className="actions">
        <Button variant="default" disabled={!pen.lines.length} onClick={pen.undo}>
          Undo stroke
        </Button>
        <Button disabled={!pen.lines.length} onClick={() => place(pen.lines, width)}>
          Place signature
        </Button>
      </div>
    </Modal>
  )
}
