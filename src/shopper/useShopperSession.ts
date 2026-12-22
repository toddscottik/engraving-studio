import { useEffect, useRef, useState } from 'react'
import { bundledFonts, FontLoadError, loadFamily } from '../editor/artwork/bundledFonts'
import type { FontName, Fonts } from '../geometry/geometry'
import { draftLayers, type MerchantDraft } from '../merchant/draft.ts'
import type { MerchantVariant } from '../merchant/variant.ts'
import {
  applyShopperEdit,
  canRedoShopper,
  canUndoShopper,
  createShopperSession,
  redoShopper,
  undoShopper,
  type ShopperEdit,
  type ShopperEditOptions,
  type ShopperSession,
} from './session.ts'

export type ShopperFontStatus = {
  loading: boolean
  error: string
}

function initialSelection(preset: MerchantDraft) {
  const starting = new Set(preset.startingLayers.map((entry) => entry.layer.id))
  return draftLayers(preset).find((layer) => starting.has(layer.id))?.id ?? ''
}

export function useShopperSession(variant: MerchantVariant, fonts: Fonts = bundledFonts) {
  const [session, setSession] = useState(() => createShopperSession(variant))
  const sessionRef = useRef(session)
  sessionRef.current = session
  const [selectedId, setSelectedId] = useState(() => initialSelection(session.preset))
  const [fontStatus, setFontStatus] = useState<ShopperFontStatus>({ loading: false, error: '' })
  const [, setRevision] = useState(0)
  const bump = () => setRevision((value) => value + 1)

  function commit(next: ShopperSession) {
    if (next === sessionRef.current) {
      // A denied edit must still re-render controlled inputs whose DOM value
      // the browser already changed.
      bump()
      return false
    }
    sessionRef.current = next
    setSession(next)
    return true
  }

  function edit(value: ShopperEdit, options?: ShopperEditOptions) {
    const next = applyShopperEdit(sessionRef.current, value, options)
    return commit(next)
  }

  function select(id: string) {
    if (!sessionRef.current.preset.startingLayers.some((entry) => entry.layer.id === id)) return
    setSelectedId(id)
  }

  function undo() {
    return commit(undoShopper(sessionRef.current))
  }

  function redo() {
    return commit(redoShopper(sessionRef.current))
  }

  useEffect(() => {
    let cancelled = false
    const requested = new Set<FontName>()
    for (const layer of draftLayers(session.preset)) {
      if (layer.type === 'text' && typeof layer.font === 'string' && !fonts[layer.font])
        requested.add(layer.font)
    }
    if (!requested.size) {
      setFontStatus((current) => (current.loading ? { ...current, loading: false } : current))
      return
    }
    setFontStatus((current) => ({ ...current, loading: true, error: '' }))
    void Promise.all(Array.from(requested, (name) => loadFamily(name)))
      .then(() => {
        if (!cancelled) setFontStatus({ loading: false, error: '' })
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setFontStatus({
            loading: false,
            error:
              error instanceof FontLoadError ? error.message : 'Could not load the bundled lettering fonts.',
          })
      })
    return () => {
      cancelled = true
    }
  }, [fonts, session.preset])

  async function changeFont(layerId: string, font: FontName) {
    setFontStatus({ loading: true, error: '' })
    try {
      if (!fonts[font]) await loadFamily(font)
      const next = applyShopperEdit(sessionRef.current, { type: 'font', layerId, font })
      if (next === sessionRef.current) {
        bump()
        setFontStatus({ loading: false, error: '' })
        return false
      }
      sessionRef.current = next
      setSession(next)
      setFontStatus({ loading: false, error: '' })
      return true
    } catch (error) {
      setFontStatus({
        loading: false,
        error:
          error instanceof FontLoadError ? error.message : 'Could not load ' + font + '. Please try again.',
      })
      return false
    }
  }

  return {
    session,
    selectedId,
    select,
    edit,
    undo,
    redo,
    canUndo: canUndoShopper(session),
    canRedo: canRedoShopper(session),
    fontStatus,
    changeFont,
  }
}
