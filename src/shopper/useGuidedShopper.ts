import { useMemo, useState } from 'react'
import paper from 'paper'
import type { FontName, Fonts } from '../geometry/geometry.ts'
import { engravingArea, type Surface } from '../geometry/surface.ts'
import { draftLayers, type MerchantDraft, type StartingLayer } from '../merchant/draft.ts'
import type { MerchantVariant } from '../merchant/variant.ts'
import { validateShopperSubmission } from './fit.ts'
import { restoreShopperSession, type ShopperRestoreInput } from './restore.ts'
import { shopperFontAllowed, shopperOfferedFonts } from './rules.ts'
import type { ShopperSession } from './session.ts'
import { useShopperSession } from './useShopperSession.ts'

export type GuidedShopperPosition = { x: number; y: number }

export function selectGuidedTarget(preset: MerchantDraft): StartingLayer | undefined {
  const captions = preset.startingLayers.filter((entry) => entry.layer.type === 'text')
  return captions.find((entry) => entry.caption?.required === true) ?? captions[0]
}

export function guidedFinishLabel(option: { id: string; name: string }): string {
  return option.name.trim() || option.id
}

function captionText(session: ShopperSession, layerId: string): string | undefined {
  const layer = session.preset.startingLayers.find((entry) => entry.layer.id === layerId)?.layer
  return layer?.type === 'text' ? layer.text : undefined
}

export function useGuidedShopper(
  variant: MerchantVariant,
  fonts: Fonts,
  restore?: ShopperRestoreInput,
  allowActiveFontFallback = true,
) {
  const initial = useMemo(() => {
    const target = selectGuidedTarget(variant.preset)
    const initialPositions = new Map<string, GuidedShopperPosition>()
    for (const entry of variant.preset.startingLayers)
      initialPositions.set(entry.layer.id, { x: entry.layer.x, y: entry.layer.y })
    return {
      targetId: target?.layer.id ?? '',
      exampleText: target?.layer.type === 'text' ? target.layer.text : '',
      initialPositions,
    }
  }, [variant])
  const restored = useMemo(
    () =>
      restore
        ? restoreShopperSession(variant, restore.baseline, restore.snapshot, initial.targetId)
        : undefined,
    [initial.targetId, restore, variant],
  )
  const shop = useShopperSession(variant, fonts, initial.targetId, {
    nameInput: restore ? restore.snapshot.name : null,
    ...(restored ? { initialSession: restored.session } : {}),
    allowActiveFontFallback,
  })
  // null means the original merchant caption is only an example. The input
  // becomes a live string as soon as the shopper edits it, even when empty.
  const [name, setName] = useState<string | null>(restore ? restore.snapshot.name : null)

  const areaResult = useMemo(() => {
    const surface = shop.session.preset.surface as Surface
    const noArea =
      surface.boundary === null || (surface.boundary === undefined && !shop.session.preset.sector)
    try {
      if (noArea) return { area: new paper.Path({ insert: false }), hasArea: false }
      const area = engravingArea(
        surface,
        shop.session.preset.sector ?? { inner: 0.1, outer: 0.2, angle: 0, sweep: 1 },
      )
      return { area, hasArea: !area.isEmpty() }
    } catch {
      return { area: new paper.Path({ insert: false }), hasArea: false }
    }
  }, [shop.session.preset.sector, shop.session.preset.surface])

  // `fonts` is a mutable registry filled asynchronously by the font loader.
  // Track its loaded keys so validation never memoizes a stale missing-font state.
  const fontsSignature = Object.keys(fonts).sort().join('|')
  const fontsForValidation = useMemo(() => {
    const view: Fonts = {}
    for (const name of fontsSignature ? fontsSignature.split('|') : []) {
      const key = name as FontName
      const families = fonts[key]
      if (families) view[key] = families
    }
    return view
  }, [fonts, fontsSignature])
  const validation = useMemo(
    () =>
      validateShopperSubmission(shop.session, {
        fonts: fontsForValidation,
        nameLayerId: initial.targetId,
        name,
      }),
    [fontsForValidation, initial.targetId, name, shop.session],
  )
  const missingFont = draftLayers(shop.session.preset).some(
    (layer) => layer.type === 'text' && typeof layer.font === 'string' && !fonts[layer.font],
  )
  const fontsAreSettled = () =>
    !shop.isFontWorkPending() &&
    !shop.fontStatus.loading &&
    !shop.fontStatus.error &&
    !draftLayers(shop.session.preset).some(
      (layer) => layer.type === 'text' && typeof layer.font === 'string' && !fonts[layer.font],
    )
  const fontsSettled = !shop.fontStatus.loading && !shop.fontStatus.error && !missingFont

  const targetEntry = shop.session.preset.startingLayers.find((entry) => entry.layer.id === initial.targetId)
  const targetLayer = targetEntry?.layer.type === 'text' ? targetEntry.layer : undefined
  const selectedId = shop.selectedId
  const selectedEntry = shop.session.preset.startingLayers.find((entry) => entry.layer.id === selectedId)
  const selectedPosition = initial.initialPositions.get(selectedId)
  const canResetPlacement = selectedEntry?.permissions?.move === true && !!selectedPosition
  const fontBlocked = targetEntry ? !shopperFontAllowed(targetEntry) : true
  const offeredFonts = targetEntry ? shopperOfferedFonts(targetEntry) : []
  const finishes = shop.session.preset.finishes.filter(
    (option) => option.id.length > 0 && option.id.length <= 128,
  )
  const selectedFinish = finishes.find((option) => option.id === shop.session.finishId)

  function setNameLive(value: string) {
    setName(value)
    if (!initial.targetId) return
    const current = shop.currentSession()
    const currentText = captionText(current, initial.targetId)
    const changed = shop.edit(
      { type: 'wording', layerId: initial.targetId, text: value },
      { merge: `guided-name:${initial.targetId}`, nameInput: value },
    )
    // Typing the current spelling exactly is accepted without changing the
    // preset wording; record it as its own undo step when it is a valid
    // nonblank spelling, and ignore invalid blank input.
    if (!changed && value === currentText && value.trim().length > 0) {
      const entry = current.preset.startingLayers.find((row) => row.layer.id === initial.targetId)
      const maxLength = entry?.caption?.maxLength ?? 128
      if (
        entry &&
        shopperFontAllowed(entry) &&
        Array.from(value).length <= 128 &&
        Array.from(value.normalize()).length <= maxLength
      )
        shop.setNameInput(value)
    }
  }

  function sessionName(next: ShopperSession) {
    return next.nameInput === undefined ? null : next.nameInput
  }

  function restoreName(before: string | null, next: ShopperSession) {
    const after = sessionName(next)
    // Undoing an unrelated move or finish edit keeps the live raw name draft
    // (including invalid blank or over-limit input). Only committed wording or
    // example provenance changes replace the name input.
    if (after !== before) setName(after)
  }

  function undo() {
    const before = sessionName(shop.currentSession())
    const next = shop.undo()
    if (next) restoreName(before, next)
    return !!next
  }

  function redo() {
    const before = sessionName(shop.currentSession())
    const next = shop.redo()
    if (next) restoreName(before, next)
    return !!next
  }

  function resetPlacement() {
    if (!selectedEntry || selectedEntry.permissions?.move !== true || !selectedPosition) return false
    return shop.edit({
      type: 'move',
      layerId: selectedEntry.layer.id,
      x: selectedPosition.x,
      y: selectedPosition.y,
    })
  }

  function changeFinish(finishId: string) {
    return shop.edit({ type: 'finish', finishId })
  }

  async function changeFont(font: FontName) {
    if (!initial.targetId) return false
    return shop.changeFont(initial.targetId, font)
  }

  return {
    ...shop,
    initial,
    targetId: initial.targetId,
    targetEntry,
    targetLayer,
    exampleText: initial.exampleText,
    name,
    setName: setNameLive,
    validation,
    area: areaResult.area,
    hasArea: areaResult.hasArea,
    measured: validation.measured,
    affectedLetters: validation.affectedLetters,
    fontBlocked,
    offeredFonts,
    fontsSignature,
    missingFont,
    fontsSettled,
    fontsAreSettled,
    finishes,
    selectedFinish,
    selectedEntry,
    selectedPosition,
    canResetPlacement,
    resetPlacement,
    changeFinish,
    changeFont,
    undo,
    redo,
  }
}

export type GuidedShopperController = ReturnType<typeof useGuidedShopper>
