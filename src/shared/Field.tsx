import { useEffect, useState } from 'react'
import { NumberInput } from '@mantine/core'

type FieldProps = {
  label: string
  value: number
  change: (n: number) => void
  min?: number
  max?: number
  suffix?: string
  commitOnBlur?: boolean
}

export function Field({
  label,
  value,
  change,
  min = -10000,
  max = 10000,
  suffix = ' mm',
  commitOnBlur,
}: FieldProps) {
  const [draft, setDraft] = useState<number | string | null>(null)
  useEffect(() => {
    setDraft((current) => {
      if (current === null) return current
      if (typeof current === 'number' && current === value) return current
      if (typeof current === 'string' && current.trim() !== '' && Number(current) === value) return current
      return null
    })
  }, [value])
  function apply(n: number | string | null) {
    if (typeof n === 'number' && n !== value) change(Math.min(max, Math.max(min, n)))
    setDraft(null)
  }
  return (
    <NumberInput
      label={label}
      size="sm"
      min={min}
      max={max}
      suffix={suffix}
      step={suffix === '°' ? 1 : 0.1}
      decimalScale={2}
      value={draft ?? +value.toFixed(2)}
      onChange={(v) => {
        setDraft(v)
        if (!commitOnBlur && typeof v === 'number' && v >= min && v <= max) change(v)
      }}
      onBlur={() => apply(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}
