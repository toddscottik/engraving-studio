import { useState } from 'react'
import { useMediaQuery } from '@mantine/hooks'

export type InspectorTab = 'artwork' | 'template' | 'merchant'

export function useEditorMode(scaled: boolean) {
  const [inspector, setInspector] = useState<InspectorTab>('artwork')
  const templateMode = inspector === 'template'
  const merchantMode = inspector === 'merchant'
  const [guides, setGuides] = useState(true)
  const [preview, setPreview] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [fieldOpen, setEditingField] = useState(false)
  const editingField = fieldOpen && scaled && !templateMode
  const [drawer, setDrawer] = useState(false)
  const narrow = useMediaQuery('(max-width: 900px)')

  function editArtwork() {
    setInspector('artwork')
    setEditingField(false)
    setPreview(false)
  }
  function switchInspector(tab: boolean | InspectorTab) {
    const next = typeof tab === 'boolean' ? (tab ? 'template' : 'artwork') : tab
    setInspector(next)
    setEditingField(false)
    setPreview(false)
  }
  function togglePreview() {
    setEditingField(false)
    setPreview(!preview)
  }
  function startDrawing() {
    setDrawing(true)
    editArtwork()
  }
  function toggleField() {
    setEditingField(!editingField)
    setPreview(false)
    setGuides(true)
    if (editingField && narrow) setDrawer(false)
  }

  return {
    inspector,
    templateMode,
    merchantMode,
    preview,
    drawing,
    editingField,
    guides,
    setGuides,
    drawer,
    openDrawer: () => setDrawer(true),
    closeDrawer: () => setDrawer(false),
    narrow,
    switchInspector,
    togglePreview,
    toggleField,
    editArtwork,
    startDrawing,
    endDrawing: () => setDrawing(false),
    closeField: () => setEditingField(false),
  }
}
