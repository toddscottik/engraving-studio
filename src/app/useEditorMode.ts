import { useState } from 'react'
import { useMediaQuery } from '@mantine/hooks'

export function useEditorMode(scaled: boolean) {
  const [templateMode, setTemplateMode] = useState(false)
  const [guides, setGuides] = useState(true)
  const [preview, setPreview] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [fieldOpen, setEditingField] = useState(false)
  const editingField = fieldOpen && scaled && !templateMode
  const [drawer, setDrawer] = useState(false)
  const narrow = useMediaQuery('(max-width: 900px)')

  function editArtwork() {
    setEditingField(false)
    setPreview(false)
  }
  function switchInspector(template: boolean) {
    setTemplateMode(template)
    editArtwork()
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
    templateMode,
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
