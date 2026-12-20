import { useState } from 'react'
import { Button, Tooltip } from '@mantine/core'
import { Download } from 'lucide-react'
import { artworkSvg, download } from '../project/files'
import type { Measured } from '../geometry/geometry'
import { outputLayout } from './output'
import type { Surface } from '../geometry/surface'

export function ExportButtons({
  measured,
  surface,
  blocked,
  notify,
  perLayer,
}: {
  measured: Measured[]
  surface: Surface
  blocked: string
  notify: (message: string) => void
  perLayer: boolean
}) {
  const [printing, setPrinting] = useState(false)
  const layout = outputLayout(measured, surface)
  const reason = blocked || layout.reason
  async function printSheet() {
    setPrinting(true)
    notify('')
    try {
      const { placementPdf } = await import('./placement')
      const pdf = await placementPdf(measured, surface)
      download('placement.pdf', 'application/pdf', new Uint8Array(pdf))
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create the placement sheet.')
    } finally {
      setPrinting(false)
    }
  }
  const mm = (value: number) => Number(value.toFixed(3))
  const details =
    'reason' in layout ? null : (
      <div className="export-details">
        <dl>
          <dt>Artwork</dt>
          <dd>
            {mm(layout.bounds.width)} × {mm(layout.bounds.height)} mm
          </dd>
          <dt>Center offset</dt>
          <dd>
            X {mm(layout.bounds.center.x)}, Y {mm(layout.bounds.center.y)} mm
          </dd>
          <dt>Page</dt>
          <dd>
            {mm(layout.width)} × {mm(layout.height)} mm
          </dd>
        </dl>
        {perLayer
          ? 'Full layout. Download one SVG per setup in the marking field settings.'
          : 'Check size and position after import.'}
      </div>
    )
  return (
    <>
      <Tooltip
        label={reason || 'Print the placement sheet at 100% and check the scale bar.'}
        position="bottom-end"
        multiline
        maw={260}
        openDelay={250}
        events={{ hover: true, focus: true, touch: false }}
      >
        <span className="export-action pdf-action" tabIndex={reason ? 0 : undefined}>
          <Button
            size="sm"
            variant="default"
            disabled={!!reason}
            loading={printing}
            onClick={printSheet}
            aria-label="Placement PDF"
          >
            <span className="pdf-label">Placement&nbsp;</span>PDF
          </Button>
        </span>
      </Tooltip>
      <Tooltip
        label={reason || details}
        position="bottom-end"
        offset={8}
        openDelay={250}
        multiline
        maw={310}
        events={{ hover: true, focus: true, touch: false }}
      >
        <span className="export-action" tabIndex={reason ? 0 : undefined}>
          <Button
            size="sm"
            color="dark"
            disabled={!!reason}
            leftSection={<Download />}
            onClick={() =>
              download(
                surface.photo ? 'artwork.svg' : 'chainring.svg',
                'image/svg+xml',
                artworkSvg(measured, surface),
              )
            }
          >
            Export SVG
          </Button>
        </span>
      </Tooltip>
    </>
  )
}
