import type { ReactNode } from 'react'
import { Button, Menu } from '@mantine/core'
import { ChevronDown, Eye, FolderOpen, ImagePlus, Redo2, Save, Tag, Undo2 } from 'lucide-react'
import { useEditor } from '../store'

type Props = {
  drawing: boolean
  marking: boolean
  editing: boolean
  preview: boolean
  templateMode: boolean
  togglePreview: () => void
  newPhoto: () => void
  openProject: () => void
  openMerchant: () => void
  openMerchantFile: () => void
  save: () => void
  children: ReactNode
}

export function EditorHeader({
  drawing,
  marking,
  editing,
  preview,
  templateMode,
  togglePreview,
  newPhoto,
  openProject,
  openMerchant,
  openMerchantFile,
  save,
  children,
}: Props) {
  const {
    undo,
    redo,
    past,
    future,
    design: { layers },
  } = useEditor()
  return (
    <header>
      <div className="brand">
        <svg viewBox="0 0 36 36" width="34" height="34" aria-label="Laser engraving" role="img">
          <path fill="#192d3e" d="M10 2h16v6H10zm1 8h14l-4 7h-6zM2 28h13l3 3 3-3h13v5H2z" />
          <path
            fill="none"
            stroke="#1479c7"
            strokeWidth="2.1"
            strokeLinecap="round"
            d="M18 18v9m-4-3-3-3m11 3 3-3"
          />
        </svg>
        Engraving Studio
      </div>
      <div className="history">
        <button aria-label="Undo" disabled={!past.length || drawing || marking} onClick={undo}>
          <Undo2 />
        </button>
        <button aria-label="Redo" disabled={!future.length || drawing || marking} onClick={redo}>
          <Redo2 />
        </button>
      </div>
      <div className="project-actions">
        <Menu shadow="md" position="bottom-end">
          <Menu.Target>
            <Button variant="default" size="sm" disabled={drawing} rightSection={<ChevronDown />}>
              Project
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<ImagePlus />} onClick={newPhoto}>
              New from photo
            </Menu.Item>
            <Menu.Item leftSection={<FolderOpen />} onClick={openProject}>
              Open project
            </Menu.Item>
            <Menu.Item leftSection={<Save />} disabled={marking || editing} onClick={save}>
              Save project
            </Menu.Item>
            <Menu.Item leftSection={<Tag />} onClick={openMerchant}>
              Merchant authoring
            </Menu.Item>
            <Menu.Item leftSection={<FolderOpen />} onClick={openMerchantFile}>
              Open merchant file
            </Menu.Item>
            {marking && <Menu.Label>Finish or cancel the current marking to save.</Menu.Label>}
          </Menu.Dropdown>
        </Menu>
        <Button
          size="sm"
          variant="default"
          disabled={drawing || templateMode || (!layers.length && !preview)}
          leftSection={<Eye />}
          onClick={togglePreview}
        >
          {preview ? 'Exit preview' : 'Preview'}
        </Button>
        {children}
      </div>
    </header>
  )
}
