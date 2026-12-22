// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import {
  clipboardImageIsTextPicture,
  editorImagePaste,
  isClipboardImageFile,
  pasteImageFilesIntoEditor,
  pastedImageInputFromFile,
  pastedNoteImagesFromClipboard,
  readSystemClipboard,
  readSystemClipboardForNote
} from './editor-paste-images'

function stubClipboard(clipboard: Partial<Clipboard> | undefined): void {
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })
}

function clipboardItem(parts: Record<string, BlobPart>): ClipboardItem {
  return {
    types: Object.keys(parts),
    getType: async (type: string) => new Blob([parts[type]], { type })
  } as unknown as ClipboardItem
}

afterEach(() => stubClipboard(undefined))

describe('editor paste images', () => {
  it('recognizes clipboard image files by MIME type or image extension', () => {
    expect(isClipboardImageFile(new File(['x'], 'clip', { type: 'image/png' }))).toBe(true)
    expect(isClipboardImageFile(new File(['x'], 'Screenshot.webp', { type: '' }))).toBe(true)
    expect(isClipboardImageFile(new File(['x'], 'notes.txt', { type: 'text/plain' }))).toBe(false)
  })

  it('converts a pasted image file into a bridge payload', async () => {
    const file = new File([Uint8Array.from([1, 2, 3])], 'clip.png', { type: 'image/png' })

    const input = await pastedImageInputFromFile(file)

    expect(input.mimeType).toBe('image/png')
    expect(input.suggestedName).toBe('clip.png')
    expect([...new Uint8Array(input.data)]).toEqual([1, 2, 3])
  })
})

describe('text that arrives with a picture of itself (#1062)', () => {
  const wordHtml =
    '<html><head><style>p{margin:0}</style></head><body><!--StartFragment--><p class="MsoNormal">Copied from Word</p></body></html>'
  const browserImageHtml = '<meta charset="utf-8"><img src="https://example.com/a.png" alt="A chart">'
  const png = new File(['x'], 'image.png', { type: 'image/png' })
  const transfer = (data: Record<string, string>): DataTransfer =>
    ({ files: [png], items: [], getData: (type: string) => data[type] ?? '' }) as unknown as DataTransfer

  it('pastes the text of a Word copy, not its picture', () => {
    expect(pastedNoteImagesFromClipboard(transfer({ 'text/plain': 'Copied from Word', 'text/html': wordHtml }))).toEqual([])
  })

  it.each([
    ['a screenshot', {}],
    ['an image file with its name beside it', { 'text/plain': 'chart.png' }],
    ['an image copied in a browser', { 'text/html': browserImageHtml }],
    ['an image copied with its address', { 'text/plain': 'https://example.com/a.png', 'text/html': browserImageHtml }]
  ])('still pastes %s as an image', (_name, data) => {
    expect(pastedNoteImagesFromClipboard(transfer(data as Record<string, string>))).toEqual([png])
  })

  it('does not take a style sheet for words', () => {
    expect(clipboardImageIsTextPicture('x', '<style>p{color:red}</style><img src="a.png">')).toBe(false)
  })

  it('reads the clipboard the same way for the menu and Vim', async () => {
    stubClipboard({
      read: vi.fn().mockResolvedValue([
        clipboardItem({ 'image/png': 'png', 'text/plain': 'Copied from Word', 'text/html': wordHtml })
      ])
    })
    const { images, text } = await readSystemClipboardForNote()
    expect(images).toEqual([])
    expect(text).toBe('Copied from Word')
    // A cover asks for a picture, so it still gets one.
    expect((await readSystemClipboard()).images).toHaveLength(1)
  })
})

describe('reading the system clipboard', () => {
  it('returns a clipboard image as a nameless file, with any text beside it', async () => {
    stubClipboard({
      read: vi.fn().mockResolvedValue([clipboardItem({ 'image/png': 'png-bytes', 'text/plain': 'caption' })])
    })

    const { images, text } = await readSystemClipboard()

    expect(images).toHaveLength(1)
    expect(images[0].type).toBe('image/png')
    expect(images[0].name).toBe('')
    expect(text).toBe('caption')
    const input = await pastedImageInputFromFile(images[0])
    expect(input.suggestedName).toBeNull()
  })

  it('reads plain text when the clipboard holds no image', async () => {
    stubClipboard({ read: vi.fn().mockResolvedValue([clipboardItem({ 'text/plain': 'hello' })]) })

    expect(await readSystemClipboard()).toEqual({ images: [], text: 'hello', html: '' })
  })

  it('falls back to a text read when a full read is refused', async () => {
    stubClipboard({
      read: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')),
      readText: vi.fn().mockResolvedValue('fallback')
    })

    expect(await readSystemClipboard()).toEqual({ images: [], text: 'fallback', html: '' })
  })

  it('yields nothing when the clipboard cannot be read at all', async () => {
    stubClipboard({ readText: vi.fn().mockRejectedValue(new Error('blocked')) })
    expect(await readSystemClipboard()).toEqual({ images: [], text: '', html: '' })

    stubClipboard(undefined)
    expect(await readSystemClipboard()).toEqual({ images: [], text: '', html: '' })
  })
})

describe('pasting clipboard images into an editor', () => {
  const image = new File(['x'], '', { type: 'image/png' })

  it('hands the files to the editor import, at the requested position', () => {
    let headAtImport = -1
    const importImages = vi.fn((_files: File[], view: EditorView) => {
      headAtImport = view.state.selection.main.head
    })
    const view = new EditorView({
      state: EditorState.create({ doc: 'one\ntwo', extensions: [editorImagePaste.of(importImages)] })
    })

    expect(pasteImageFilesIntoEditor(view, [image], 3)).toBe(true)
    expect(importImages).toHaveBeenCalledWith([image], view)
    expect(headAtImport).toBe(3)
    view.destroy()
  })

  it('declines when the editor has no image import or there is no image', () => {
    const importImages = vi.fn()
    const plain = new EditorView({ state: EditorState.create({ doc: 'one' }) })
    const notes = new EditorView({
      state: EditorState.create({ doc: 'one', extensions: [editorImagePaste.of(importImages)] })
    })

    expect(pasteImageFilesIntoEditor(plain, [image], 2)).toBe(false)
    expect(plain.state.selection.main.head).toBe(0)
    expect(pasteImageFilesIntoEditor(notes, [])).toBe(false)
    expect(importImages).not.toHaveBeenCalled()
    plain.destroy()
    notes.destroy()
  })
})
