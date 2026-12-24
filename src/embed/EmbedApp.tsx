import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@mantine/core'
import { GuidedShopper } from '../shopper/GuidedShopper.tsx'
import type { ShopperRestoreInput } from '../shopper/restore.ts'
import type { ShopperSubmissionSnapshot } from '../shopper/submission.ts'
import type { EmbedConfig } from './config.ts'
import {
  attachCartLine,
  openShopperSession,
  postShopperSubmission,
  RevisionStaleError,
  serializeShopperSubmissionRequest,
  type OpenedSession,
} from './service.ts'

type Phase = 'loading' | 'ready' | 'error' | 'exited'

type PendingAttach = {
  readonly sessionId: string
  readonly requestJson: string
  readonly submissionId: string
}

type StaleMarker = {
  readonly sessionId: string
  readonly baseline: OpenedSession['variant']
}

const staleNotice =
  'The store updated this preset while you were submitting. Your details were kept where the new rules allow. Check the updated preview and confirm again.'

function postToParent(message: Record<string, unknown>) {
  if (window.parent === window) return
  try {
    window.parent.postMessage(message, window.location.origin)
  } catch {
    // A parent that lives at another origin cannot receive same-origin messages.
  }
}

export function EmbedConfigError({ message }: { message: string }) {
  return (
    <main className="embed-state" role="alert" data-embed-state="error">
      <div className="embed-state-card">
        <h1>Personalization unavailable</h1>
        <p>{message}</p>
        <p>The storefront needs to open this editor with its embedding configuration.</p>
      </div>
    </main>
  )
}

export function EmbedApp({ config }: { config: EmbedConfig }) {
  const [run, setRun] = useState(0)
  const [phase, setPhase] = useState<Phase>('loading')
  const [errorMessage, setErrorMessage] = useState('')
  const [session, setSession] = useState<OpenedSession | null>(null)
  const [flowKey, setFlowKey] = useState(0)
  const [restore, setRestore] = useState<ShopperRestoreInput | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)
  const pendingAttachRef = useRef<PendingAttach | null>(null)
  const staleRef = useRef<StaleMarker | null>(null)

  useEffect(() => {
    let active = true
    setPhase('loading')
    setErrorMessage('')
    setSession(null)
    setRestore(undefined)
    setNotice(null)
    pendingAttachRef.current = null
    staleRef.current = null
    openShopperSession(config).then(
      (opened) => {
        if (!active) return
        staleRef.current = null
        setSession(opened)
        setFlowKey((value) => value + 1)
        setPhase('ready')
      },
      (error: unknown) => {
        if (!active) return
        setErrorMessage(
          error instanceof Error && error.message.trim()
            ? error.message
            : 'Could not start personalization. Please try again.',
        )
        setPhase('error')
      },
    )
    return () => {
      active = false
    }
  }, [config, run])

  const retry = useCallback(() => setRun((value) => value + 1), [])

  const exited = useCallback(() => {
    postToParent({ type: 'engraving:exit', shopId: config.shopId, variantId: config.variantId })
    pendingAttachRef.current = null
    staleRef.current = null
    setSession(null)
    setRestore(undefined)
    setNotice(null)
    setPhase('exited')
  }, [config.shopId, config.variantId])

  async function refreshAfterStale(
    snapshot: ShopperSubmissionSnapshot,
    priorSession: OpenedSession,
  ): Promise<void> {
    const existing = staleRef.current
    const marker: StaleMarker =
      existing && existing.sessionId === priorSession.sessionId
        ? existing
        : { sessionId: priorSession.sessionId, baseline: priorSession.variant }
    // Mark the old session stale before attempting the fresh open so a failed
    // refresh keeps it permanently blocked from further submissions.
    staleRef.current = marker
    let fresh: OpenedSession
    try {
      fresh = await openShopperSession(config)
    } catch {
      throw new Error('the preset changed, but an updated personalization session could not be opened')
    }
    if (staleRef.current?.sessionId === priorSession.sessionId) staleRef.current = null
    pendingAttachRef.current = null
    setSession(fresh)
    setRestore({ baseline: marker.baseline, snapshot })
    setNotice(staleNotice)
    setFlowKey((value) => value + 1)
    setPhase('ready')
  }

  async function handleSubmit(snapshot: ShopperSubmissionSnapshot): Promise<void> {
    if (!session) throw new Error('the personalization session is not ready')
    const staleMarker = staleRef.current
    if (staleMarker && staleMarker.sessionId === session.sessionId) {
      // Once a session has been rejected stale, retries only try to open a
      // fresh session; the old stale session is never posted to again.
      await refreshAfterStale(snapshot, session)
      throw new Error('the preset changed; check the updated preview and confirm again')
    }
    const requestJson = serializeShopperSubmissionRequest(session, snapshot)
    try {
      const pending = pendingAttachRef.current
      let submissionId: string
      if (pending && pending.sessionId === session.sessionId && pending.requestJson === requestJson) {
        // Retry only the cart attachment after a cart failure so the same
        // already-validated submission is attached instead of creating another.
        submissionId = pending.submissionId
      } else {
        const submitted = await postShopperSubmission(config, session, requestJson)
        submissionId = submitted.submissionId
        pendingAttachRef.current = {
          sessionId: session.sessionId,
          requestJson,
          submissionId,
        }
      }
      const attached = await attachCartLine(config, session.sessionId, submissionId)
      pendingAttachRef.current = null
      setNotice(null)
      postToParent({
        type: 'engraving:submitted',
        shopId: config.shopId,
        variantId: config.variantId,
        lineId: attached.lineId,
        updated: attached.updated,
        sessionId: session.sessionId,
        revisionId: session.revisionId,
        submissionId,
      })
    } catch (error) {
      if (error instanceof RevisionStaleError) {
        staleRef.current = { sessionId: session.sessionId, baseline: session.variant }
        await refreshAfterStale(snapshot, session)
        // The keyed remount below replaces this shopper instance in the
        // unconfirmed edit step; throwing keeps this instance from reporting
        // success for the stale session.
        throw new Error('the preset changed; check the updated preview and confirm again', {
          cause: error,
        })
      }
      throw error
    }
  }

  if (phase === 'loading') {
    return (
      <main className="embed-state" role="status" data-embed-state="loading">
        <div className="embed-state-card">
          <h1>Loading personalization…</h1>
          <p>Preparing the published design options.</p>
        </div>
      </main>
    )
  }

  if (phase === 'error') {
    return (
      <main className="embed-state" role="alert" data-embed-state="error">
        <div className="embed-state-card">
          <h1>Personalization unavailable</h1>
          <p>{errorMessage}</p>
          <Button size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      </main>
    )
  }

  if (phase === 'exited' || !session) {
    return (
      <main className="embed-state" role="status" data-embed-state="exited" data-embed-exited>
        <div className="embed-state-card">
          <h1>Personalization closed</h1>
          <p>You can close this panel or start a new personalization.</p>
          <Button size="sm" onClick={retry}>
            Start a new personalization
          </Button>
        </div>
      </main>
    )
  }

  return (
    <div
      className="embed-shell"
      data-embed-state="ready"
      data-embed-shop={config.shopId}
      data-embed-variant={config.variantId}
      data-embed-line={config.lineId ?? ''}
    >
      {notice && (
        <p className="embed-notice" role="status" data-embed-notice="stale">
          {notice}
        </p>
      )}
      <GuidedShopper
        key={flowKey}
        variant={session.variant}
        fonts={session.fonts}
        allowActiveFontFallback={false}
        onExit={exited}
        onSubmit={handleSubmit}
        {...(restore ? { restore } : {})}
      />
    </div>
  )
}
