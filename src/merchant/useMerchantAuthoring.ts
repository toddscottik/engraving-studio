import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import type { Fonts, Layer } from '../geometry/geometry'
import type { Surface } from '../geometry/surface'
import { useEditor, type Design } from '../store'
import { FontLoadError, loadFamily } from '../editor/artwork/bundledFonts'
import { download, photoSize, ProjectError } from '../project/files'
import { MerchantDraftError, openMerchantDraft, serializeMerchantDraft } from '../project/merchant'
import { MerchantVariantError, openMerchantVariant, serializeMerchantVariant } from '../project/variant'
import {
  addFinish,
  addProvenance,
  compileDraft,
  copyVariant,
  createAuthoringMeta,
  designFromDraft,
  metaFromDraft,
  removeFinish,
  removeProvenance,
  setCopyIdentity,
  withCaptionFont,
  withCaptionRules,
  withFinish,
  withFinishId,
  withIdentity,
  withLayerPermission,
  withLayerRole,
  withProvenance,
  type AuthoringMeta,
  type FinishRow,
  type LayerRole,
  type ProvenanceRow,
} from './authoring'
import {
  draftLayers,
  type CaptionRules,
  type LayerPermissions,
  type MerchantDraft,
  type MerchantIdentity,
} from './draft'
import { publicationEligibility, reviewVariant, setVariantFinish, type MerchantVariant } from './variant'

type Options = {
  fonts: Fonts
  setMessage: (message: string) => void
  onOpened: (design: Design) => void
}

async function verifyPhoto(surface: Surface) {
  const { photo } = surface
  if (!photo) return
  const size = await photoSize(photo.src).catch(() => {
    throw new MerchantDraftError('The embedded reference photo could not be decoded.')
  })
  if (size.width !== photo.width || size.height !== photo.height)
    throw new MerchantDraftError('The reference photo dimensions do not match the saved preset.')
}

async function loadBundledFonts(layers: Layer[]) {
  await Promise.all(
    layers.map((layer) =>
      layer.type === 'text' && typeof layer.font === 'string' ? loadFamily(layer.font) : undefined,
    ),
  )
}

function isVariantFile(value: unknown) {
  return (
    typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'merchant-variant'
  )
}

export function useMerchantAuthoring({ fonts, setMessage, onOpened }: Options) {
  const { design, selected, replace } = useEditor()
  const [meta, setMeta] = useState<AuthoringMeta | null>(null)
  const [variant, setVariant] = useState<MerchantVariant | null>(null)
  const [reviewer, setReviewer] = useState('')
  const [reviewNote, setReviewNote] = useState('')
  const [pendingCount, setPendingCount] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  const compiled = useMemo((): { draft?: MerchantDraft; error: string } => {
    if (!meta) return { error: '' }
    try {
      return { draft: compileDraft(design, meta), error: '' }
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : 'Could not build the merchant draft.',
      }
    }
  }, [design, meta])

  const eligibility = useMemo(
    () => (variant ? publicationEligibility(variant, { fonts }) : null),
    [variant, fonts],
  )

  function updateMeta(next: AuthoringMeta) {
    setMeta(next)
  }

  function start() {
    // Pending file reads compare design identity before applying their results.
    // A new draft is a new document even when its geometry stays unchanged.
    replace({ ...design }, selected)
    setMeta(createAuthoringMeta(design.layers))
    setVariant(null)
    setReviewer('')
    setReviewNote('')
    setMessage('')
  }

  function reset() {
    setMeta(null)
    setVariant(null)
    setReviewer('')
    setReviewNote('')
  }

  function saveDraft() {
    if (!compiled.draft) {
      setMessage(compiled.error || 'Start a merchant draft first.')
      return
    }
    try {
      download('studio.merchant-draft.json', 'application/json', serializeMerchantDraft(compiled.draft))
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save this merchant draft.')
    }
  }

  function saveVariant() {
    if (!variant) {
      setMessage('Copy the draft to a variant before saving a variant.')
      return
    }
    try {
      download('studio.merchant-variant.json', 'application/json', serializeMerchantVariant(variant))
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save this merchant variant.')
    }
  }

  function copyToVariant() {
    if (!compiled.draft) {
      setMessage(compiled.error || 'Finish the merchant draft before copying it to a variant.')
      return
    }
    try {
      const next = copyVariant(compiled.draft, meta?.finishId ?? '')
      setVariant(next)
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not copy this draft to a variant.')
    }
  }

  function changeFinishId(finishId: string) {
    if (!meta) return
    // The source draft selection is used for new copies and stays independent of
    // the finish already selected on an existing variant copy.
    updateMeta(withFinishId(meta, finishId))
  }

  function changeCopyFinish(finishId: string) {
    if (!variant) return
    try {
      setVariant(setVariantFinish(variant, finishId))
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not choose this copy finish.')
    }
  }

  function changeCopyIdentity(patch: Partial<MerchantIdentity>) {
    if (!variant) return
    try {
      setVariant(setCopyIdentity(variant, patch))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update the variant copy.')
    }
  }

  function markReviewed() {
    if (!variant) return
    const by = reviewer.trim()
    if (!by) {
      setMessage('Enter a reviewer name before marking the variant reviewed.')
      return
    }
    try {
      const note = reviewNote.trim()
      setVariant(
        reviewVariant(variant, {
          by,
          at: new Date().toISOString(),
          ...(note ? { note } : {}),
        }),
      )
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not record this review.')
    }
  }

  async function loadFile(file: File) {
    setPendingCount((count) => count + 1)
    const openedDesign = useEditor.getState().design
    try {
      const text = await file.text()
      let value: unknown
      try {
        value = JSON.parse(text)
      } catch {
        throw new MerchantDraftError('Choose a valid merchant draft or variant file.')
      }
      const openedVariant = isVariantFile(value) ? openMerchantVariant(text) : null
      const draft = openedVariant ? openedVariant.preset : openMerchantDraft(text)
      await verifyPhoto(draft.surface)
      await loadBundledFonts(draftLayers(draft))
      if (useEditor.getState().design !== openedDesign)
        throw new MerchantDraftError(
          'The design changed while opening this merchant file. Open it again to replace your edits.',
        )
      const next = designFromDraft(draft)
      replace(next, next.layers.at(-1)?.id)
      if (openedVariant) {
        setMeta({ ...metaFromDraft(draft), finishId: openedVariant.finishId })
        setVariant(openedVariant)
        setReviewer(openedVariant.review.status === 'reviewed' ? openedVariant.review.by : '')
        setReviewNote(openedVariant.review.status === 'reviewed' ? (openedVariant.review.note ?? '') : '')
      } else {
        setMeta(metaFromDraft(draft))
        setVariant(null)
        setReviewer('')
        setReviewNote('')
      }
      onOpened(next)
      setMessage('')
    } catch (error) {
      const known =
        error instanceof MerchantDraftError ||
        error instanceof MerchantVariantError ||
        error instanceof ProjectError ||
        error instanceof FontLoadError
      setMessage(
        known
          ? error.message
          : 'Could not open this merchant file. Choose a valid merchant draft or variant .json file.',
      )
    } finally {
      setPendingCount((count) => Math.max(0, count - 1))
    }
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const current = event.currentTarget
    const file = current.files?.[0]
    if (file) void loadFile(file)
    current.value = ''
  }

  function patchLayerRole(layer: Layer, role: LayerRole) {
    if (meta) updateMeta(withLayerRole(meta, layer, role))
  }

  function patchLayerPermission(layer: Layer, permission: keyof LayerPermissions, enabled: boolean) {
    if (meta) updateMeta(withLayerPermission(meta, layer, permission, enabled))
  }

  function patchCaptionRules(layer: Layer, patch: Partial<CaptionRules>) {
    if (meta) updateMeta(withCaptionRules(meta, layer, patch))
  }

  function patchCaptionFont(layer: Layer, font: Parameters<typeof withCaptionFont>[2], enabled: boolean) {
    if (meta) updateMeta(withCaptionFont(meta, layer, font, enabled))
  }

  function patchIdentity(target: 'variant' | 'face', patch: Partial<MerchantIdentity>) {
    if (meta) updateMeta(withIdentity(meta, target, patch))
  }

  function patchFinish(index: number, patch: Partial<FinishRow>) {
    if (meta) updateMeta(withFinish(meta, index, patch))
  }

  function patchProvenance(index: number, patch: Partial<ProvenanceRow>) {
    if (meta) updateMeta(withProvenance(meta, index, patch))
  }

  return {
    active: meta !== null,
    pending: pendingCount > 0,
    meta,
    variant,
    draft: compiled.draft,
    draftError: compiled.error,
    eligibility,
    reviewer,
    reviewNote,
    setReviewer,
    setReviewNote,
    fileInput: { ref: input, accept: '.json', onChange: choose },
    openFile: () => input.current?.click(),
    start,
    reset,
    saveDraft,
    saveVariant,
    copyToVariant,
    changeFinishId,
    changeCopyFinish,
    changeCopyIdentity,
    markReviewed,
    patchIdentity,
    patchLayerRole,
    patchLayerPermission,
    patchCaptionRules,
    patchCaptionFont,
    addFinish: () => meta && updateMeta(addFinish(meta)),
    patchFinish,
    removeFinish: (index: number) => meta && updateMeta(removeFinish(meta, index)),
    addProvenance: () => meta && updateMeta(addProvenance(meta)),
    patchProvenance,
    removeProvenance: (index: number) => meta && updateMeta(removeProvenance(meta, index)),
  }
}

export type MerchantAuthoring = ReturnType<typeof useMerchantAuthoring>
