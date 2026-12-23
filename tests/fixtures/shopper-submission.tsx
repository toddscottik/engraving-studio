import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider, createTheme } from '@mantine/core'
import '../../src/styles/mantine.css'
import '../../src/styles/index.css'
import '../../src/styles/shopper.css'
import { GuidedShopper } from '../../src/shopper/GuidedShopper.tsx'
import { bundledFonts, loadFamily } from '../../src/editor/artwork/bundledFonts.ts'
import type { Fonts } from '../../src/geometry/geometry.ts'
import type { MerchantVariant } from '../../src/merchant/variant.ts'
import type { ShopperSubmissionSnapshot } from '../../src/shopper/submission.ts'

type Behavior = 'none' | 'sync' | 'throw' | 'pending'

type HarnessConfig = {
  variant: MerchantVariant
  behavior?: Behavior
  errorMessage?: string
  preloadInter?: boolean
  passFonts?: boolean
  strict?: boolean
}

type PendingSubmission = {
  resolve: () => void
  reject: (error: Error) => void
}

type FrozenNodes = Record<string, boolean>
type MutationErrors = Record<string, string>

type CallInfo = {
  snapshot: ShopperSubmissionSnapshot
  keys: string[]
  placementKeys: string[]
  finishKeys: string[]
  frozen: boolean
  frozenNodes: FrozenNodes
  mutationErrors: MutationErrors
}

type HarnessState = {
  calls: ShopperSubmissionSnapshot[]
  behavior: Behavior
  errorMessage: string
  exitCount: number
  exited: boolean
  pending: PendingSubmission[]
  rootMounted: boolean
  setBehavior: (behavior: Behavior, errorMessage?: string) => void
  resolveNext: () => boolean
  rejectNext: (message?: string) => boolean
  getState: () => {
    behavior: Behavior
    callCount: number
    exitCount: number
    pendingCount: number
    exited: boolean
    rootMounted: boolean
  }
  getCalls: () => CallInfo[]
  unmount: () => void
}

declare global {
  interface Window {
    __SHOPPER_SUBMISSION_CONFIG__?: HarnessConfig
    __shopperSubmission?: HarnessState
  }
}

function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

function deepFrozen(value: unknown, seen = new Set<object>()): boolean {
  if (!isObject(value)) return true
  if (seen.has(value)) return true
  seen.add(value)
  if (!Object.isFrozen(value)) return false
  return Reflect.ownKeys(value).every((key) => deepFrozen(value[key], seen))
}

function mutationError(run: () => void): string {
  try {
    run()
    return 'accepted'
  } catch (error) {
    return error instanceof Error ? error.name : 'error'
  }
}

function callInfo(snapshot: ShopperSubmissionSnapshot): CallInfo {
  const payload = JSON.parse(JSON.stringify(snapshot)) as ShopperSubmissionSnapshot
  const preset = snapshot.preset
  const surface = preset.surface
  const photo = surface.photo
  const reference = surface.reference
  const firstExclusion = surface.exclusions[0]
  const firstStarting = preset.startingLayers[0]
  const firstFixed = preset.fixedArt[0]
  const firstFinish = preset.finishes[0]
  const frozenNodes: FrozenNodes = {
    root: Object.isFrozen(snapshot),
    placement: Object.isFrozen(snapshot.placement),
    finish: Object.isFrozen(snapshot.finish),
    variant: Object.isFrozen(snapshot.variant),
    face: Object.isFrozen(snapshot.face),
    preset: Object.isFrozen(preset),
    surface: Object.isFrozen(surface),
    exclusions: Object.isFrozen(surface.exclusions),
    startingLayers: Object.isFrozen(preset.startingLayers),
    startingEntry: Object.isFrozen(firstStarting),
    startingLayer: firstStarting ? Object.isFrozen(firstStarting.layer) : false,
    fixedArt: Object.isFrozen(preset.fixedArt),
    finishes: Object.isFrozen(preset.finishes),
    provenance: Object.isFrozen(preset.provenance),
  }
  if (photo) {
    frozenNodes.photo = Object.isFrozen(photo)
    frozenNodes.photoSrc = Object.isFrozen(photo.src)
  }
  if (reference) {
    frozenNodes.reference = Object.isFrozen(reference)
    frozenNodes.referencePixels = Object.isFrozen(reference.pixels)
    const firstPixel = reference.pixels[0]
    if (firstPixel) frozenNodes.referencePixel = Object.isFrozen(firstPixel)
  }
  if (firstExclusion) {
    frozenNodes.exclusionsFirst = Object.isFrozen(firstExclusion)
    frozenNodes.exclusionPoints = Object.isFrozen(firstExclusion.points)
  }
  if (firstFixed) frozenNodes.fixedArtFirst = Object.isFrozen(firstFixed)
  if (firstFinish) frozenNodes.finishesFirst = Object.isFrozen(firstFinish)

  return {
    snapshot: payload,
    keys: Object.keys(snapshot).sort(),
    placementKeys: Object.keys(snapshot.placement).sort(),
    finishKeys: Object.keys(snapshot.finish).sort(),
    frozen: deepFrozen(snapshot),
    frozenNodes,
    mutationErrors: {
      rootName: mutationError(() => {
        ;(snapshot as unknown as { name: string }).name = 'MUTATED'
      }),
      placementX: mutationError(() => {
        ;(snapshot.placement as unknown as { x: number }).x = 999
      }),
      layerText: mutationError(() => {
        const layer = snapshot.preset.startingLayers[0]?.layer
        if (layer?.type !== 'text') throw new Error('Missing text layer')
        ;(layer as unknown as { text: string }).text = 'MUTATED'
      }),
      surfaceClearance: mutationError(() => {
        ;(snapshot.preset.surface as unknown as { clearance: number }).clearance = 99
      }),
    },
  }
}

const config = window.__SHOPPER_SUBMISSION_CONFIG__
const container = document.getElementById('root')
if (!config) throw new Error('Missing shopper submission harness config')
if (!container) throw new Error('Missing shopper submission harness root')

const root = createRoot(container)
const state: HarnessState = {
  calls: [],
  behavior: config.behavior ?? 'sync',
  errorMessage: config.errorMessage ?? 'Workshop unavailable.',
  exitCount: 0,
  exited: false,
  pending: [],
  rootMounted: true,
  setBehavior(behavior, errorMessage) {
    state.behavior = behavior
    if (errorMessage !== undefined) state.errorMessage = errorMessage
  },
  resolveNext() {
    const pending = state.pending.shift()
    if (!pending) return false
    pending.resolve()
    return true
  },
  rejectNext(message) {
    const pending = state.pending.shift()
    if (!pending) return false
    pending.reject(new Error(message ?? state.errorMessage))
    return true
  },
  getState() {
    return {
      behavior: state.behavior,
      callCount: state.calls.length,
      exitCount: state.exitCount,
      pendingCount: state.pending.length,
      exited: state.exited,
      rootMounted: state.rootMounted,
    }
  },
  getCalls() {
    return state.calls.map(callInfo)
  },
  unmount() {
    state.rootMounted = false
    root.unmount()
  },
}
window.__shopperSubmission = state

function handleSubmit(snapshot: ShopperSubmissionSnapshot): void | Promise<void> {
  state.calls.push(snapshot)
  if (state.behavior === 'sync') return
  if (state.behavior === 'throw') throw new Error(state.errorMessage)
  if (state.behavior === 'pending') {
    return new Promise<void>((resolve, reject) => {
      state.pending.push({ resolve, reject })
    })
  }
}

const theme = createTheme({ fontFamily: 'Inter, Segoe UI, sans-serif', defaultRadius: 'md' })

function HarnessApp() {
  const [flowMounted, setFlowMounted] = useState(true)
  const omitSubmit = (config?.behavior ?? 'sync') === 'none'

  function exitFlow() {
    state.exitCount += 1
    state.exited = true
    setFlowMounted(false)
  }

  if (!flowMounted)
    return (
      <p role="status" data-shopper-exited>
        Flow exited
      </p>
    )
  const fontProps = config?.passFonts ? { fonts: bundledFonts as Fonts } : {}
  return (
    <div className="shopper-overlay">
      <div
        className="shopper-dialog guided-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shopper-preview-title"
        tabIndex={-1}
      >
        <GuidedShopper
          variant={config!.variant}
          {...fontProps}
          onExit={exitFlow}
          {...(omitSubmit ? {} : { onSubmit: handleSubmit })}
        />
      </div>
    </div>
  )
}

async function start() {
  if (config?.preloadInter !== false) {
    try {
      await loadFamily('Inter')
    } catch {
      // Let GuidedShopper surface the unavailable font state.
    }
  }
  const app = (
    <MantineProvider theme={theme}>
      <HarnessApp />
    </MantineProvider>
  )
  root.render(config?.strict ? <StrictMode>{app}</StrictMode> : app)
}

void start()
