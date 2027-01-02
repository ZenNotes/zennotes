/** Hand a file to the browser as a download. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Long enough for the browser to start reading the blob.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Download a note's Markdown under the note's own file name (#1216). */
export function saveMarkdown(relPath: string, body: string): void {
  saveBlob(
    new Blob([body], { type: 'text/markdown;charset=utf-8' }),
    relPath.split('/').pop() || 'Note.md'
  )
}
