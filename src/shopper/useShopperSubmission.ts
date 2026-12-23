import { useEffect, useRef, useState } from 'react'
import type { Fonts } from '../geometry/geometry.ts'
import { validateShopperSubmission } from './fit.ts'
import type { ShopperSubmission } from './fit.ts'
import type { ShopperSession } from './session.ts'
import { createShopperSubmissionSnapshot, type ShopperSubmissionSnapshot } from './submission.ts'

export type ShopperSubmissionStep = 'edit' | 'review'
export type ShopperSubmissionStatus = 'idle' | 'submitting' | 'error' | 'preview' | 'success'
export type ShopperSubmissionResult = 'preview' | 'success' | null

export type UseShopperSubmissionOptions = {
  session: ShopperSession
  name: string | null
  nameLayerId: string
  fonts: Fonts
  validation: ShopperSubmission
  fontsSettled: boolean
  fontsSettledNow?: () => boolean
  onSubmit?: (submission: ShopperSubmissionSnapshot) => void | Promise<void>
}

type Approval = {
  session: ShopperSession
  name: string | null
  fontsSignature: string
  fontsSettled: boolean
}

function submissionError(error: unknown) {
  const detail = error instanceof Error ? error.message.trim() : typeof error === 'string' ? error.trim() : ''
  return detail
    ? `Could not submit this design: ${detail.replace(/\.$/, '')}. Your details are unchanged. Please try again.`
    : 'Could not submit this design. Your details are unchanged. Please try again.'
}

export function useShopperSubmission(options: UseShopperSubmissionOptions) {
  const { session, name, nameLayerId, fonts, validation, fontsSettled, fontsSettledNow, onSubmit } = options
  const nowSettled = () => (fontsSettledNow ? fontsSettledNow() : fontsSettled)
  const fontsSignature = Object.keys(fonts).sort().join('|')
  const [step, setStep] = useState<ShopperSubmissionStep>('edit')
  const [confirmed, setConfirmedState] = useState(false)
  const [status, setStatusState] = useState<ShopperSubmissionStatus>('idle')
  const statusRef = useRef<ShopperSubmissionStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ShopperSubmissionResult>(null)
  const approvalRef = useRef<Approval | null>(null)
  const inFlightRef = useRef(false)
  const requestRef = useRef(0)
  const mountedRef = useRef(true)
  const latestRef = useRef({ session, name })
  latestRef.current = { session, name }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestRef.current += 1
    }
  }, [])

  function setStatus(next: ShopperSubmissionStatus) {
    statusRef.current = next
    setStatusState(next)
  }

  const approval = approvalRef.current
  const approvalCurrent =
    confirmed &&
    step === 'review' &&
    approval !== null &&
    approval.session === session &&
    approval.name === name &&
    approval.fontsSignature === fontsSignature &&
    approval.fontsSettled === fontsSettled

  useEffect(() => {
    if (confirmed && !approvalCurrent) {
      setConfirmedState(false)
      approvalRef.current = null
      if (statusRef.current === 'error') {
        statusRef.current = 'idle'
        setStatusState('idle')
        setError(null)
      }
    }
  }, [approvalCurrent, confirmed])

  useEffect(() => {
    if (
      step === 'review' &&
      status !== 'submitting' &&
      status !== 'preview' &&
      status !== 'success' &&
      (!validation.valid || !fontsSettled)
    ) {
      setStep('edit')
      setConfirmedState(false)
      approvalRef.current = null
      setError(null)
      setResult(null)
      statusRef.current = 'idle'
      setStatusState('idle')
    }
  }, [fontsSettled, status, step, validation.valid])

  const canReview = step === 'edit' && validation.valid && fontsSettled && status !== 'submitting'
  const canSubmit =
    step === 'review' &&
    approvalCurrent &&
    validation.valid &&
    fontsSettled &&
    status !== 'submitting' &&
    status !== 'preview' &&
    status !== 'success'

  function openReview() {
    if (!canReview || !nowSettled()) return false
    setConfirmedState(false)
    approvalRef.current = null
    setError(null)
    setResult(null)
    setStatus('idle')
    setStep('review')
    return true
  }

  function backToEdit() {
    if (statusRef.current === 'submitting' || inFlightRef.current) return false
    requestRef.current += 1
    setStep('edit')
    setConfirmedState(false)
    approvalRef.current = null
    setError(null)
    setResult(null)
    setStatus('idle')
    return true
  }

  function setConfirmed(value: boolean) {
    if (!value) {
      setConfirmedState(false)
      approvalRef.current = null
      return
    }
    if (
      step !== 'review' ||
      !validation.valid ||
      !fontsSettled ||
      !nowSettled() ||
      status === 'submitting' ||
      status === 'preview' ||
      status === 'success'
    )
      return
    approvalRef.current = { session, name, fontsSignature, fontsSettled }
    setConfirmedState(true)
  }

  async function submit() {
    if (
      statusRef.current === 'submitting' ||
      statusRef.current === 'preview' ||
      statusRef.current === 'success' ||
      inFlightRef.current
    )
      return false
    if (step !== 'review' || !confirmed || !approvalRef.current || name === null) return false
    const approved = approvalRef.current
    if (
      approved.session !== session ||
      approved.name !== name ||
      approved.fontsSignature !== fontsSignature ||
      approved.fontsSettled !== fontsSettled ||
      !fontsSettled ||
      !nowSettled()
    ) {
      setConfirmedState(false)
      approvalRef.current = null
      return false
    }

    let fresh: ShopperSubmission
    try {
      fresh = validateShopperSubmission(session, { fonts, nameLayerId, name })
    } catch (validationError) {
      setError(submissionError(validationError))
      setStatus('error')
      return false
    }
    if (!fresh.valid) {
      setConfirmedState(false)
      approvalRef.current = null
      setError('This design is not ready to submit. Go back to edit to fix it.')
      setStatus('error')
      return false
    }

    let snapshot: ShopperSubmissionSnapshot
    try {
      snapshot = createShopperSubmissionSnapshot(session, { nameLayerId, name })
    } catch (snapshotError) {
      setError(submissionError(snapshotError))
      setStatus('error')
      return false
    }

    inFlightRef.current = true
    setError(null)
    setResult(null)
    if (!onSubmit) {
      setStatus('preview')
      setResult('preview')
      inFlightRef.current = false
      return true
    }

    const token = ++requestRef.current
    const submittedSession = session
    const submittedName = name
    setStatus('submitting')
    try {
      const pending = onSubmit(snapshot)
      if (pending && typeof (pending as PromiseLike<void>).then === 'function') {
        await Promise.resolve(pending)
        if (!mountedRef.current || requestRef.current !== token) {
          inFlightRef.current = false
          return false
        }
        if (latestRef.current.session !== submittedSession || latestRef.current.name !== submittedName) {
          inFlightRef.current = false
          setError('The design changed while submitting. Review it again.')
          setStatus('error')
          return false
        }
        inFlightRef.current = false
        setResult('success')
        setStatus('success')
        return true
      }
      inFlightRef.current = false
      setResult('success')
      setStatus('success')
      return true
    } catch (submitError) {
      inFlightRef.current = false
      if (!mountedRef.current || requestRef.current !== token) return false
      setError(submissionError(submitError))
      setStatus('error')
      return false
    }
  }

  return {
    step,
    confirmed: confirmed && approvalCurrent,
    setConfirmed,
    status,
    error,
    result,
    isSubmitting: status === 'submitting',
    canReview,
    canSubmit,
    approvalCurrent,
    openReview,
    backToEdit,
    submit,
  }
}

export type ShopperSubmissionController = ReturnType<typeof useShopperSubmission>
