import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const stylesSource = readFileSync(new URL('../styles/index.css', import.meta.url), 'utf8')

describe('editor and preview typography rhythm', () => {
  it('uses the same content line-height for editor and preview headings', () => {
    expect(stylesSource).toMatch(
      /\.cm-editor\s*\{[^}]*--z-heading-line-height:\s*var\(--z-editor-line-height,\s*1\.7\);/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen\s*\{[^}]*--z-heading-line-height:\s*var\(--z-editor-line-height,\s*1\.7\);/s
    )
  })

  it('maps preview block spacing to the shared split-view rhythm and removes extra editor heading padding', () => {
    expect(stylesSource).toMatch(/\.cm-editor\s*\{[^}]*--z-heading-bottom-gap:\s*0px;/s)
    expect(stylesSource).toMatch(
      /\.prose-zen\s*\{[^}]*--z-prose-line-gap:\s*calc\(var\(--z-editor-line-height,\s*1\.7\)\s*\*\s*1em\);/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen\s*\{[^}]*--z-prose-rendered-gap:\s*calc\(var\(--z-prose-line-gap\)\s*\*\s*0\.6\);/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen\s*\{[^}]*--z-prose-block-gap:\s*var\(--z-prose-rendered-gap\);/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen\s*\{[^}]*--z-prose-section-gap:\s*var\(--z-prose-rendered-gap\);/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen\s*\{[^}]*--z-prose-heading-gap:\s*var\(--z-prose-rendered-gap\);/s
    )
    expect(stylesSource).toMatch(/\.prose-zen h1\s*\{[^}]*margin-bottom:\s*var\(--z-prose-heading-gap\);/s)
    expect(stylesSource).toMatch(/\.prose-zen h2\s*\{[^}]*margin-top:\s*var\(--z-prose-section-gap\);/s)
    expect(stylesSource).toMatch(/\.prose-zen h3\s*\{[^}]*margin-top:\s*var\(--z-prose-section-gap\);/s)
    expect(stylesSource).toMatch(/\.prose-zen h4\s*\{[^}]*margin-top:\s*var\(--z-prose-section-gap\);/s)
    expect(stylesSource).toMatch(/\.prose-zen h5\s*\{[^}]*margin-top:\s*var\(--z-prose-section-gap\);/s)
    expect(stylesSource).toMatch(/\.prose-zen h6\s*\{[^}]*margin-top:\s*var\(--z-prose-section-gap\);/s)
  })

  it('keeps rendered code blocks on the same text rhythm as the editor', () => {
    expect(stylesSource).toMatch(/\.prose-zen pre code\s*\{[^}]*font-size:\s*1em;/s)
    expect(stylesSource).toMatch(
      /\.prose-zen pre code\s*\{[^}]*line-height:\s*var\(--z-editor-line-height,\s*1\.7\);/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen \.zen-code-block\s*\{[^}]*--z-code-toolbar-line:\s*max\(var\(--z-prose-line-gap\),\s*28px\);/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen \.zen-code-block pre\s*\{[^}]*padding:\s*var\(--z-code-toolbar-line\)\s*16px\s*var\(--z-prose-line-gap\);/s
    )
  })

  it('leaves on-screen controls out of an exported page', () => {
    // Not in `@media print`: the export measures its pages on screen first, so
    // the controls must be gone by then (see the comment on the rule).
    const hidden = stylesSource.match(
      /\n\.export-note-shell\s+\.prose-zen\s+:is\(([^)]*)\)\s*\{\s*display:\s*none;\s*\}/
    )?.[1]
    expect(hidden?.split(',').map((selector) => selector.trim())).toEqual([
      '.zen-code-block-toolbar',
      '.zen-diagram-toolbar',
      '.zen-diagram-zoom-controls',
      '.JXG_navigation',
      '.local-asset-embed-open',
      '.local-asset-embed-audio',
      '.local-file-attachment-open'
    ])
    expect(stylesSource).toMatch(
      /\.export-note-shell \.prose-zen video::-webkit-media-controls\s*\{\s*display:\s*none !important;/
    )
    expect(stylesSource).toMatch(
      /\.export-note-shell \.prose-zen details\.callout > summary\.callout-title::after\s*\{\s*content:\s*none;/
    )
  })

  it('keeps every card of an exported page whole', () => {
    const whole = stylesSource.match(
      /\n\.export-note-shell\s+\.prose-zen\s+:is\(([^)]*)\)\s*\{\s*break-inside:\s*avoid;\s*\}/
    )?.[1]
    expect(whole?.split(',').map((selector) => selector.trim())).toEqual([
      '.mermaid',
      '.zen-tikz',
      '.zen-d2',
      '.zen-jsxgraph',
      '.zen-function-plot',
      '.zen-embed',
      '.zen-bookmark',
      '.excalidraw-embed-host',
      '.local-asset-embed',
      '.local-file-attachment'
    ])
    // Taller than a page, they would print over the text that follows them.
    expect(stylesSource).toMatch(
      /\.export-note-shell \.prose-zen :is\(\.mermaid, \.zen-tikz, \.zen-d2\) svg,\s*\.export-note-shell \.prose-zen \.local-asset-embed-video\s*\{\s*max-height:/
    )
  })

  it('keeps a heading with its text and a picture at its own size in both exports', () => {
    expect(stylesSource).toMatch(
      /\.export-note-shell \.prose-zen :is\(h1, h2, h3, h4, h5, h6\)\s*\{[^}]*break-after:\s*avoid;/
    )
    expect(stylesSource).toMatch(
      /\.export-note-shell img\s*\{[^}]*max-height:\s*9in;[^}]*object-fit:\s*contain;/
    )
    expect(stylesSource).toMatch(
      /\.export-note-shell \.prose-zen \.local-image-embed-image\s*\{\s*width:\s*auto;\s*height:\s*auto;/
    )
  })

  it('indents an exported list by its widest number', () => {
    expect(stylesSource).toMatch(
      /\.export-note-shell \.prose-zen ol\s*\{\s*padding-left:\s*max\(1\.4em, var\(--z-export-number-chars, 3\) \* 1ch\);/
    )
  })

  it('keeps content letter spacing neutral', () => {
    expect(stylesSource).not.toMatch(/letter-spacing:\s*-/)
    expect(stylesSource).toMatch(
      /\.cm-editor \.tok-heading5\s*\{[^}]*letter-spacing:\s*0;/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen h1,\s*\.prose-zen h2,\s*\.prose-zen h3,\s*\.prose-zen h4,\s*\.prose-zen h5,\s*\.prose-zen h6\s*\{[^}]*letter-spacing:\s*0;/s
    )
    expect(stylesSource).toMatch(
      /\.prose-zen h5\s*\{[^}]*letter-spacing:\s*0;/s
    )
  })

  it('never transforms heading case in either renderer (#478)', () => {
    // H5 used to be forced to uppercase in both the editor's live preview and
    // the rendered preview, so `##### Fifth heading` read "FIFTH HEADING".
    // A heading is the author's text; only size, weight and colour vary.
    const headingRules = [
      /\.cm-editor \.tok-heading5\s*\{[^}]*\}/s,
      /\.prose-zen h5\s*\{[^}]*\}/s
    ]
    for (const rule of headingRules) {
      const match = stylesSource.match(rule)
      expect(match).not.toBeNull()
      expect(match?.[0]).not.toMatch(/text-transform:\s*(uppercase|lowercase|capitalize)/)
    }
    // …and no other heading level picked the habit up either.
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const preview = stylesSource.match(new RegExp(`\\.prose-zen h${level}\\s*\\{[^}]*\\}`, 's'))
      expect(preview?.[0] ?? '').not.toMatch(/text-transform:\s*(uppercase|lowercase|capitalize)/)
      const editor = stylesSource.match(new RegExp(`\\.cm-editor \\.tok-heading${level}\\s*\\{[^}]*\\}`, 's'))
      expect(editor?.[0] ?? '').not.toMatch(/text-transform:\s*(uppercase|lowercase|capitalize)/)
    }
  })

  it('keeps search match highlights visible inside code blocks and inline code', () => {
    // Theme-aware background so the match shows against paper/dark themes.
    expect(stylesSource).toMatch(
      /\.cm-editor \.cm-searchMatch\s*\{[^}]*background:\s*rgb\(var\(--z-yellow\)\s*\/\s*0\.4\)\s*!important;/s
    )
    // Currently-focused match stands apart from the rest.
    expect(stylesSource).toMatch(
      /\.cm-editor \.cm-searchMatch-selected\s*\{[^}]*background:\s*rgb\(var\(--z-accent\)\s*\/\s*0\.5\)\s*!important;/s
    )
    // Inline-code chip background must not occlude the match highlight.
    expect(stylesSource).toMatch(
      /\.cm-editor \.cm-searchMatch \.tok-monospace\s*\{[^}]*background:\s*transparent\s*!important;/s
    )
  })

  it('styles the built-in CodeMirror search panel with app theme tokens', () => {
    expect(stylesSource).toMatch(
      /\.cm-editor \.cm-search\s*\{[^}]*background:\s*rgb\(var\(--z-bg-softer\)\)\s*!important;/s
    )
    expect(stylesSource).toMatch(
      /\.cm-editor \.cm-search \.cm-textfield\s*\{[^}]*background:\s*rgb\(var\(--z-bg\)\)\s*!important;/s
    )
    expect(stylesSource).toMatch(
      /\.cm-editor \.cm-search \.cm-button,\s*\.cm-editor \.cm-search button\[name="close"\]\s*\{[^}]*background:\s*rgb\(var\(--z-bg-2\)\)\s*!important;/s
    )
    expect(stylesSource).toMatch(
      /\.cm-editor \.cm-search input\[type="checkbox"\]:checked\s*\{[^}]*background:\s*rgb\(var\(--z-accent\)\);/s
    )
  })

  it('keeps expanded diagram SVGs visible inside the pan and zoom viewport', () => {
    expect(stylesSource).toMatch(
      /\.zen-diagram-pan-content\s*\{[^}]*width:\s*100%;/s
    )
    expect(stylesSource).toMatch(
      /\.zen-diagram-pan-content \.zen-diagram-modal-host\s*\{[^}]*width:\s*100%;/s
    )
    expect(stylesSource).toMatch(
      /\.zen-diagram-pan-content \.zen-diagram-surface-expanded > svg,\s*\.zen-diagram-pan-content \.mermaid svg\s*\{[^}]*width:\s*100%\s*!important;/s
    )
  })

  it('supports a fullscreen expanded diagram viewport', () => {
    expect(stylesSource).toMatch(
      /\.zen-diagram-modal-shell-fullscreen\s*\{[^}]*height:\s*calc\(100vh - 44px\);/s
    )
    expect(stylesSource).toMatch(
      /\.zen-diagram-modal-shell-fullscreen\s*\{[^}]*margin-top:\s*44px;/s
    )
    expect(stylesSource).toMatch(
      /\.zen-diagram-pan-viewport-fill\s*\{[^}]*height:\s*100%;/s
    )
    expect(stylesSource).toMatch(
      /\.zen-diagram-pan-viewport-fill\s*\{[^}]*min-height:\s*0;/s
    )
  })
})
