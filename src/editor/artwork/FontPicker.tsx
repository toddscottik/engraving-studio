import { useMemo, useRef, useState } from 'react'
import { Select, TextInput } from '@mantine/core'
import { ChevronDown, Monitor, FilePlus2 } from 'lucide-react'
import { parse, type Font } from 'opentype.js'
import { fontNames, outlineRun, type Caption } from '../../geometry/geometry'
import { FontLoadError, loadFamily, loadFontPreviews } from './bundledFonts'
import { useEditor } from '../../store'

type DeviceFont = { fullName: string; family: string; postscriptName: string; blob: () => Promise<Blob> }
type LocalFontsWindow = Window & { queryLocalFonts?: () => Promise<DeviceFont[]> }
type Loaded = { id: string; name: string; face: Font }

export function useFontLibrary() {
  const [device, setDevice] = useState<DeviceFont[]>([])
  const [loaded, setLoaded] = useState(new Map<string, Loaded>())
  return { device, setDevice, loaded, setLoaded }
}

async function readFont(blob: Blob): Promise<Loaded> {
  const bytes = await blob.arrayBuffer()
  const face = parse(bytes)
  const name =
    face.names.fullName?.en || face.names.fontFamily?.en || Object.values(face.names.fullName ?? {})[0]
  if (!name || !face.unitsPerEm || !face.numGlyphs) throw Error()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const id = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  document.fonts.add(new FontFace('Studio ' + id, bytes))
  return { id, name: name.slice(0, 256), face }
}

type Props = {
  layer: Caption
  library: ReturnType<typeof useFontLibrary>
  patch: (change: Partial<Caption>) => void
}

export function FontPicker({ layer, library, patch }: Props) {
  const { loaded, device, setLoaded, setDevice } = library
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const select = useRef<HTMLInputElement>(null)
  const { font } = layer
  const value = typeof font === 'string' ? font : font.id
  const detached = typeof font !== 'string' && !loaded.has(font.id)
  const canBrowse = Boolean((window as LocalFontsWindow).queryLocalFonts)
  const options = useMemo(
    () => [
      ...fontNames.map((name) => ({ value: name as string, label: name, family: 'Studio ' + name })),
      ...Array.from(loaded.values(), (f) => ({ value: f.id, label: f.name, family: 'Studio ' + f.id })),
      ...(detached ? [{ value, label: font.name, family: 'inherit', disabled: true }] : []),
      ...device.map((f) => ({ value: 'device:' + f.postscriptName, label: f.fullName, family: f.family })),
    ],
    [loaded, device, detached, font, value],
  )
  async function browse() {
    setError('')
    try {
      const fonts = await (window as LocalFontsWindow).queryLocalFonts!()
      if (!fonts.length) throw Error()
      const unique = Array.from(new Map(fonts.map((f) => [f.postscriptName, f])).values())
      setDevice(unique.sort((a, b) => a.fullName.localeCompare(b.fullName)))
      select.current?.focus()
      select.current?.select()
    } catch {
      setError('Installed fonts are unavailable. Allow font access in your browser or open a font file.')
    }
  }
  async function resolveFont(key: string, file?: File) {
    const family = fontNames.find((name) => name === key)
    if (family) {
      await loadFamily(family)
      return family
    }
    const cached = loaded.get(key)
    if (cached) return cached
    if (file) return readFont(file)
    const source = device.find((f) => 'device:' + f.postscriptName === key)
    if (!source) throw Error('Font unavailable')
    return readFont(await source.blob())
  }

  async function choose(key: string, file?: File) {
    setError('')
    setBusy(true)
    try {
      const next = await resolveFont(key, file)
      // The user may have changed layers or edited the caption during the file read.
      const state = useEditor.getState()
      const current = state.design.layers.find((l) => l.id === layer.id)
      if (
        !input.current ||
        current?.type !== 'text' ||
        state.selected !== current.id ||
        current.font !== font
      )
        return
      let chosen: Caption['font']
      if (typeof next === 'string') {
        chosen = next
      } else {
        const { id, name, face } = next
        chosen = { id, name, glyphs: outlineRun(current.text, [face]) }
        setLoaded((prev) => new Map(prev).set(id, next))
      }
      const layers = state.design.layers.map((l) => (l === current ? { ...current, font: chosen } : l))
      state.commit({ ...state.design, layers })
    } catch (error) {
      setError(
        error instanceof FontLoadError
          ? error.message
          : 'Could not read this font. Try a different TTF, OTF or WOFF file.',
      )
    } finally {
      setBusy(false)
    }
  }
  function changeText(text: string) {
    if (typeof font === 'string') return patch({ text })
    const entry = loaded.get(font.id)
    if (!entry) return
    try {
      patch({ text, font: { ...font, glyphs: outlineRun(text, [entry.face]) } })
      setError('')
    } catch {
      setError('This font could not draw that character.')
    }
  }
  return (
    <>
      <TextInput
        className="caption"
        label="Caption"
        value={layer.text}
        maxLength={128}
        readOnly={detached}
        onChange={(e) => changeText(e.currentTarget.value)}
      />
      {detached && <p>To edit the wording, reopen {font.name} or choose another font.</p>}
      <div className="font-actions">
        <span>Font</span>
        {canBrowse && (
          <button onClick={browse} disabled={busy} title="Ask the browser for access to installed fonts">
            <Monitor />
            {device.length ? device.length + ' on device' : 'On device'}
          </button>
        )}
        <button onClick={() => input.current?.click()} disabled={busy} title="Open a TTF, OTF or WOFF font">
          <FilePlus2 />
          Open file
        </button>
      </div>
      <input
        ref={input}
        hidden
        type="file"
        aria-label="Font file"
        accept=".ttf,.otf,.woff"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void choose('', file)
          e.target.value = ''
        }}
      />
      <Select
        aria-label="Font"
        ref={select}
        searchable
        onDropdownOpen={loadFontPreviews}
        allowDeselect={false}
        value={value}
        withScrollArea={false}
        classNames={{ options: 'font-options' }}
        onFocus={(e) => e.currentTarget.select()}
        disabled={busy}
        data={options}
        onChange={(key) => {
          if (key) void choose(key)
        }}
        leftSection={
          <span
            className="font-sample"
            style={{ fontFamily: options.find((f) => f.value === value)?.family }}
          >
            Aa
          </span>
        }
        rightSection={<ChevronDown />}
        checkIconPosition="right"
        nothingFoundMessage="No matching fonts"
        renderOption={({ option }) => (
          <>
            <span className="font-sample" style={{ fontFamily: (option as (typeof options)[number]).family }}>
              Aa
            </span>
            <span className="font-name" title={option.label}>
              {option.label}
            </span>
          </>
        )}
      />
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
    </>
  )
}
