import { useRef, useState, type ChangeEvent } from 'react'
import { ProjectError, readProjectFile, readArtwork, saveProject } from './files'
import { measure, type Fonts } from '../geometry/geometry'
import type { useLayers } from '../editor/artwork/layers'
import { useEditor, type Design } from '../store'
import { engravingArea } from '../geometry/surface'
import { ArtworkImportError } from './svg'
import { FontLoadError, loadFamily } from '../editor/artwork/bundledFonts'

type Options = {
  fonts: Fonts
  area: ReturnType<typeof engravingArea>
  layers: Pick<ReturnType<typeof useLayers>, 'add' | 'placement'>
  onOpened: (design: Design) => void
  setMessage: (message: string) => void
  merchantActive: () => boolean
}

export function useProjectFiles({
  fonts,
  area,
  layers: { add, placement },
  onOpened,
  setMessage,
  merchantActive,
}: Options) {
  const { design, commit, replace } = useEditor()
  const upload = useRef<HTMLInputElement>(null)
  const project = useRef<HTMLInputElement>(null)
  const [projectSession, setProjectSession] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)
  function save() {
    try {
      saveProject(design)
      setMessage('')
    } catch (error) {
      setMessage(
        error instanceof ProjectError
          ? error.message
          : 'Could not save this project. Your changes are still in the editor.',
      )
    }
  }
  async function loadFile(file: File, kind: 'svg' | 'project') {
    setPendingCount((count) => count + 1)
    try {
      const text = await file.text()
      if (kind === 'project') {
        const next = await readProjectFile(text)
        await Promise.all(
          next.layers.map((layer) =>
            layer.type === 'text' && typeof layer.font === 'string' ? loadFamily(layer.font) : undefined,
          ),
        )
        if (useEditor.getState().design !== design)
          throw new ProjectError(
            'The design changed while opening this project. Open it again to replace your edits.',
          )
        const nextArea = engravingArea(next.surface, next.sector)
        const checked = next.layers.map((layer) => measure(layer, nextArea, fonts))
        const issue = checked.find((m) => !m.valid)
        const selected = issue?.layer.id ?? next.layers.at(-1)?.id
        // Leaving an active merchant document clears its history; a personal
        // project replacement can still be undone.
        if (merchantActive()) replace(next, selected)
        else commit(next, selected)
        setProjectSession((n) => n + 1)
        onOpened(next)
        setMessage('')
      } else {
        const graphic = {
          ...placement(),
          type: 'svg' as const,
          name: file.name,
          paths: readArtwork(text),
          sourceSvg: text,
          scale: 1,
        }
        measure(graphic, area, fonts)
        add(graphic)
      }
    } catch (error) {
      setMessage(
        error instanceof ArtworkImportError || error instanceof ProjectError || error instanceof FontLoadError
          ? error.message
          : kind === 'svg'
            ? 'Could not read the SVG geometry. Check the paths and try again.'
            : 'Could not open this project. Choose a valid .engraving.json file.',
      )
    } finally {
      setPendingCount((count) => Math.max(0, count - 1))
    }
  }

  function choose(kind: 'svg' | 'project') {
    return (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget
      const file = input.files?.[0]
      if (file) void loadFile(file, kind)
      input.value = ''
    }
  }

  return {
    save,
    projectSession,
    pending: pendingCount > 0,
    openProject: () => project.current?.click(),
    uploadSvg: () => upload.current?.click(),
    projectInput: { ref: project, accept: '.json', onChange: choose('project') },
    svgInput: { ref: upload, accept: '.svg', onChange: choose('svg') },
  }
}
