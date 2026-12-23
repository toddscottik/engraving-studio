import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@mantine/core'
import { Eye, Redo2, Sparkles, Undo2, X } from 'lucide-react'
import paper from 'paper'
import { bundledFonts } from '../editor/artwork/bundledFonts'
import { measure, type Fonts, type Measured } from '../geometry/geometry'
import { engravingArea, type Surface } from '../geometry/surface'
import { draftLayers } from '../merchant/draft'
import type { MerchantVariant } from '../merchant/variant'
import { GuidedShopper } from './GuidedShopper'
import { ShopperCanvas } from './ShopperCanvas'
import { ShopperControls } from './ShopperControls'
import { useShopperSession } from './useShopperSession'
import '../styles/shopper.css'

export type ShopperPreviewProps = {
  variant: MerchantVariant
  onExit: () => void
  fonts?: Fonts
}

function tabbableControls(dialog: HTMLElement) {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]'),
  ).filter((element) => {
    if (!(element.tabIndex >= 0)) return false
    if (element.matches(':disabled')) return false
    if (element.closest('[inert]')) return false
    if (element instanceof HTMLInputElement && element.type === 'hidden') return false
    if (element.getClientRects().length === 0) return false
    const style = window.getComputedStyle(element)
    return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse'
  })
}

export function ShopperPreview({ variant, onExit, fonts = bundledFonts }: ShopperPreviewProps) {
  const { session, selectedId, select, edit, undo, redo, canUndo, canRedo, fontStatus, changeFont } =
    useShopperSession(variant, fonts)
  const { preset, finishId } = session
  const dialogRef = useRef<HTMLDivElement>(null)
  const tryFlowRef = useRef<HTMLButtonElement>(null)
  const wasGuided = useRef(false)
  const [guided, setGuided] = useState(false)
  const hasStartingCaption = preset.startingLayers.some((entry) => entry.layer.type === 'text')

  useEffect(() => {
    const dialog = dialogRef.current
    const previous = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog?.focus()
    // Mantine portals such as the narrow-screen inspector drawer live outside
    // the inert editor wrapper. Make those siblings inert too while previewing.
    let top: Element | null = dialog
    while (top?.parentElement && top.parentElement !== document.body) top = top.parentElement
    const guarded = Array.from(document.body.children)
      .filter(
        (child): child is HTMLElement =>
          child !== top && child instanceof HTMLElement && !['SCRIPT', 'STYLE'].includes(child.tagName),
      )
      .map((child) => ({
        child,
        inert: child.hasAttribute('inert'),
        ariaHidden: child.getAttribute('aria-hidden'),
      }))
    for (const item of guarded) {
      item.child.setAttribute('inert', '')
      item.child.setAttribute('aria-hidden', 'true')
    }
    return () => {
      document.body.style.overflow = overflow
      for (const item of guarded) {
        if (!item.inert) item.child.removeAttribute('inert')
        if (item.ariaHidden === null) item.child.removeAttribute('aria-hidden')
        else item.child.setAttribute('aria-hidden', item.ariaHidden)
      }
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  const layers = useMemo(() => draftLayers(preset), [preset])
  const areaResult = useMemo(() => {
    const surface = preset.surface as Surface
    const noArea = surface.boundary === null || (surface.boundary === undefined && !preset.sector)
    try {
      if (noArea) return { area: new paper.Path({ insert: false }), hasArea: false }
      const area = engravingArea(surface, preset.sector ?? { inner: 0.1, outer: 0.2, angle: 0, sweep: 1 })
      return { area, hasArea: !area.isEmpty() }
    } catch {
      return { area: new paper.Path({ insert: false }), hasArea: false }
    }
  }, [preset.sector, preset.surface])

  const fontLoading = fontStatus.loading
  const measured = useMemo(() => {
    return layers.map((layer): Measured => {
      // A bundled family may arrive after the first render. Leave its caption
      // blank until the load settles, then measure it with the real outlines.
      if (fontLoading && layer.type === 'text' && typeof layer.font === 'string' && !fonts[layer.font]) {
        return {
          layer,
          paths: [],
          outside: [],
          bounds: undefined,
          localBounds: undefined,
          baseline: undefined,
          error: '',
          valid: false,
        }
      }
      try {
        return measure(layer, areaResult.area, fonts)
      } catch (error) {
        return {
          layer,
          paths: [],
          outside: [],
          bounds: undefined,
          localBounds: undefined,
          baseline: undefined,
          error: error instanceof Error ? error.message : 'Artwork could not be measured.',
          valid: false,
        }
      }
    })
  }, [areaResult.area, fonts, fontLoading, layers])

  const missingFont = layers.some(
    (layer) => layer.type === 'text' && typeof layer.font === 'string' && !fonts[layer.font],
  )

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (guided) return
      // The inert editor can still own window-level listeners. Stop keyboard
      // events at the document so only the shopper preview handles them.
      event.stopPropagation()
      if (event.key === 'Tab') {
        const dialog = dialogRef.current
        if (!dialog) return
        const focusable = tabbableControls(dialog)
        if (!focusable.length) {
          event.preventDefault()
          return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const current = document.activeElement
        if (!(current instanceof Element) || current === dialog || !dialog.contains(current)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
          return
        }
        if (event.shiftKey && current === first) {
          event.preventDefault()
          last.focus()
          return
        }
        if (!event.shiftKey && current === last) {
          event.preventDefault()
          first.focus()
          return
        }
        return
      }
      const modifier = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (modifier && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (modifier && key === 'y') {
        event.preventDefault()
        redo()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        onExit()
        return
      }
      if (modifier || event.altKey) return
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]'))
        return
      const entry = session.preset.startingLayers.find((item) => item.layer.id === selectedId)
      if (!entry || entry.permissions?.move !== true) return
      event.preventDefault()
      const step = event.shiftKey ? 5 : 1
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
      const layer = entry.layer
      edit(
        {
          type: 'move',
          layerId: layer.id,
          x: Math.round((layer.x + dx) * 100) / 100,
          y: Math.round((layer.y + dy) * 100) / 100,
        },
        { merge: `move-keys:${layer.id}` },
      )
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [edit, guided, onExit, redo, selectedId, session, undo])

  useEffect(() => {
    if (guided) {
      wasGuided.current = true
      dialogRef.current?.focus()
    } else if (wasGuided.current) {
      wasGuided.current = false
      tryFlowRef.current?.focus()
    }
  }, [guided])

  const subtitle = preset.variant.name || preset.variant.id || 'Current merchant draft'

  return (
    <div className="shopper-overlay">
      <div
        className={guided ? 'shopper-dialog guided-dialog' : 'shopper-dialog'}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shopper-preview-title"
        ref={dialogRef}
        tabIndex={-1}
      >
        {guided ? (
          <GuidedShopper variant={variant} fonts={fonts} onExit={() => setGuided(false)} />
        ) : (
          <>
            <div className="shopper-header">
              <div className="shopper-heading">
                <span className="shopper-mark" aria-hidden="true">
                  <Eye />
                </span>
                <div>
                  <h1 id="shopper-preview-title">Shopper preview</h1>
                  <p>{subtitle} · Preview only; exiting leaves your merchant draft unchanged.</p>
                </div>
              </div>
              <div className="shopper-actions">
                {hasStartingCaption && (
                  <Button
                    ref={tryFlowRef}
                    size="xs"
                    variant="light"
                    leftSection={<Sparkles />}
                    onClick={() => setGuided(true)}
                  >
                    Try shopper flow
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<Undo2 />}
                  disabled={!canUndo}
                  title="Undo (Ctrl+Z)"
                  onClick={() => undo()}
                >
                  Undo
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<Redo2 />}
                  disabled={!canRedo}
                  title="Redo (Ctrl+Shift+Z or Ctrl+Y)"
                  onClick={() => redo()}
                >
                  Redo
                </Button>
                <Button
                  size="xs"
                  variant="light"
                  color="dark"
                  leftSection={<X />}
                  aria-label="Exit shopper preview"
                  onClick={onExit}
                >
                  Exit preview
                </Button>
              </div>
            </div>

            {(fontStatus.loading || fontStatus.error || (missingFont && !fontStatus.loading)) && (
              <div className="shopper-notices">
                {fontStatus.loading && (
                  <p className="shopper-notice" role="status">
                    Loading bundled lettering fonts…
                  </p>
                )}
                {fontStatus.error && (
                  <p className="shopper-notice warning" role="alert">
                    {fontStatus.error}
                  </p>
                )}
                {!fontStatus.loading && !fontStatus.error && missingFont && (
                  <p className="shopper-notice warning" role="alert">
                    A required lettering font is unavailable.
                  </p>
                )}
              </div>
            )}

            <div className="shopper-body">
              <ShopperCanvas
                preset={preset}
                measured={measured}
                area={areaResult.area}
                fonts={fonts}
                selectedId={selectedId}
                onSelect={select}
                onEdit={edit}
              />
              <ShopperControls
                preset={preset}
                finishId={finishId}
                selectedId={selectedId}
                fontStatus={fontStatus}
                onSelect={select}
                onEdit={edit}
                onChangeFont={changeFont}
              />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
