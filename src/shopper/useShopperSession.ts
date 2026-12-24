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
  setShopperNameInput,
  undoShopper,
  type ShopperEdit,
  type ShopperEditOptions,
  type ShopperSession,
} from './session.ts'

export type ShopperFontStatus = {
  loading: boolean
  error: string
}

function initialSelection(preset: MerchantDraft, preferredId?: string) {
  const starting = new Set(preset.startingLayers.map((entry) => entry.layer.id))
  if (preferredId && starting.has(preferredId)) return preferredId
  return draftLayers(preset).find((layer) => starting.has(layer.id))?.id ?? ''
}

const pinnedFontError = 'A required lettering font is not pinned by this personalization session.'

export function useShopperSession(
  variant: MerchantVariant,
  fonts: Fonts = bundledFonts,
  initialLayerId?: string,
  sessionOptions?: {
    nameInput?: string | null
    initialSession?: ShopperSession
    allowActiveFontFallback?: boolean
  },
) {
  const allowActiveFontFallback = sessionOptions?.allowActiveFontFallback !== false
  const [session, setSession] = useState(
    () =>
      sessionOptions?.initialSession ??
      createShopperSession(
        variant,
        sessionOptions?.nameInput === undefined ? {} : { nameInput: sessionOptions.nameInput },
      ),
  )
  const sessionRef = useRef(session)
  sessionRef.current = session
  const [selectedId, setSelectedId] = useState(() => initialSelection(session.preset, initialLayerId))
  const [fontStatus, setFontStatus] = useState<ShopperFontStatus>({ loading: false, error: '' })
  const [, setRevision] = useState(0)
  const bump = () => setRevision((value) => value + 1)
  const mountedRef = useRef(true)
  const fontPending = useRef(0)
  const fontError = useRef('')
  const fontRequest = useRef(0)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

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

  function setNameInput(nameInput: string | null) {
    const next = setShopperNameInput(sessionRef.current, nameInput)
    return commit(next)
  }

  function select(id: string) {
    if (!sessionRef.current.preset.startingLayers.some((entry) => entry.layer.id === id)) return
    setSelectedId(id)
  }

  function undo() {
    const next = undoShopper(sessionRef.current)
    return commit(next) ? next : undefined
  }

  function redo() {
    const next = redoShopper(sessionRef.current)
    return commit(next) ? next : undefined
  }

  useEffect(() => {
    let active = true
    let finished = false
    const requested = new Set<FontName>()
    for (const layer of draftLayers(session.preset)) {
      if (layer.type === 'text' && typeof layer.font === 'string' && !fonts[layer.font])
        requested.add(layer.font)
    }
    if (!requested.size) return
    if (!allowActiveFontFallback) {
      setFontStatus({ loading: false, error: pinnedFontError })
      return
    }
    fontPending.current += 1
    fontError.current = ''
    setFontStatus({ loading: true, error: '' })
    const finish = (error?: string) => {
      if (finished) return
      finished = true
      fontPending.current = Math.max(0, fontPending.current - 1)
      if (error) fontError.current = error
      if (mountedRef.current && fontPending.current === 0)
        setFontStatus({ loading: false, error: error || fontError.current })
    }
    void Promise.all(Array.from(requested, (name) => loadFamily(name))).then(
      () => finish(),
      (error: unknown) => {
        const message =
          error instanceof FontLoadError ? error.message : 'Could not load the bundled lettering fonts.'
        finish(active ? message : undefined)
      },
    )
    return () => {
      active = false
    }
  }, [allowActiveFontFallback, fonts, session.preset])

  async function changeFont(layerId: string, font: FontName) {
    const request = ++fontRequest.current
    fontPending.current += 1
    fontError.current = ''
    setFontStatus({ loading: true, error: '' })
    let errorMessage: string | undefined
    try {
      if (!fonts[font]) {
        if (!allowActiveFontFallback) {
          errorMessage = pinnedFontError
          return false
        }
        await loadFamily(font)
      }
      if (request !== fontRequest.current) return false
      const next = applyShopperEdit(sessionRef.current, { type: 'font', layerId, font })
      if (next === sessionRef.current) {
        bump()
        return false
      }
      sessionRef.current = next
      setSession(next)
      return true
    } catch (error) {
      if (request !== fontRequest.current) return false
      errorMessage =
        error instanceof FontLoadError ? error.message : 'Could not load ' + font + '. Please try again.'
      return false
    } finally {
      fontPending.current = Math.max(0, fontPending.current - 1)
      if (request === fontRequest.current) {
        if (errorMessage) fontError.current = errorMessage
        if (mountedRef.current && fontPending.current === 0)
          setFontStatus({ loading: false, error: errorMessage || fontError.current })
      } else if (mountedRef.current && fontPending.current === 0) {
        setFontStatus({ loading: false, error: fontError.current })
      }
    }
  }

  return {
    session,
    selectedId,
    select,
    edit,
    setNameInput,
    currentSession: () => sessionRef.current,
    undo,
    redo,
    canUndo: canUndoShopper(session),
    canRedo: canRedoShopper(session),
    fontStatus,
    isFontWorkPending: () => fontPending.current > 0,
    changeFont,
  }
}
