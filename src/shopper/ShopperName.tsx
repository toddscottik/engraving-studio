import { TextInput } from '@mantine/core'

export type ShopperNameProps = {
  value: string | null
  exampleText: string
  disabled: boolean
  fontBlocked: boolean
  invalid: boolean
  errorText?: string
  feedbackId?: string
  onChange: (value: string) => void
}

export function ShopperName({
  value,
  exampleText,
  disabled,
  fontBlocked,
  invalid,
  errorText,
  feedbackId = 'guided-fit-feedback',
  onChange,
}: ShopperNameProps) {
  const describedBy = `guided-name-help ${feedbackId}`
  return (
    <section className="guided-name">
      <TextInput
        label="Name"
        value={value ?? ''}
        placeholder="Enter the name to engrave"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        error={invalid ? (errorText ?? 'Check the name.') : undefined}
        aria-invalid={invalid ? 'true' : undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <p id="guided-name-help" className="guided-help">
        {fontBlocked
          ? 'Choose an allowed bundled font before entering a name.'
          : 'Enter the name to engrave. The example below is not submitted unless you type the same spelling.'}
      </p>
      <div className="guided-example" data-shopper-example data-example-text={exampleText}>
        <div className="guided-example-head">
          <span className="guided-example-badge">Example only</span>
          <span className="guided-example-note">Not orderable</span>
        </div>
        <p className="guided-example-label">Original merchant caption</p>
        <p className="guided-example-text">{exampleText || 'Empty caption'}</p>
      </div>
    </section>
  )
}
