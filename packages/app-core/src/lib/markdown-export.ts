import { stripCodeContent } from '@shared/tag-scan'

const EMBED_RE = /!\[\[[^\]]+\]\]|!\[[^\]]*\]\(\s*(?![a-z][a-z\d+.-]*:|<[a-z][a-z\d+.-]*:|\/\/)[^)\s]/i
const HTML_IMAGE_RE = /<img\b[^>]*?\ssrc\s*=\s*["']?(?![a-z][a-z\d+.-]*:|\/\/|["'\s>])/i

/**
 * Whether a note shows something that is a file of its own in the vault: an
 * image, a drawing, a PDF, another note. A Markdown export copies the note's
 * text alone, so these are what the copy cannot show. Web images travel in
 * the text, and an embed quoted in code is only text.
 */
export function embedsVaultFiles(markdown: string): boolean {
  const text = stripCodeContent(markdown)
  return EMBED_RE.test(text) || HTML_IMAGE_RE.test(text)
}
