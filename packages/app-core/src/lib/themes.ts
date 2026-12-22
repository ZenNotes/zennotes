/**
 * Registry of every theme variant the app supports. Each entry maps to a
 * `data-theme="..."` selector defined in `styles/index.css`.
 *
 * Three families, official palettes:
 *   - Gruvbox Material   (sainnhe/gruvbox-material) — light/dark × hard/medium/soft
 *   - Catppuccin         (catppuccin/nvim)           — latte / frappé / macchiato / mocha
 *   - GitHub             (projekt0n/github-nvim-theme) — light, light high-contrast,
 *                                                        dark, dark dimmed, dark high-contrast
 */

import { rankItems } from './fuzzy-score'

export type ThemeFamily =
  | 'apple'
  | 'sage'
  | 'gruvbox'
  | 'catppuccin'
  | 'github'
  | 'solarized'
  | 'one'
  | 'nord'
  | 'tokyo-night'
  | 'kanagawa'
  | 'black-metal'
  | 'rose-pine'
  // User-authored themes loaded from ~/.config/zennotes/themes (see lib/custom-themes).
  | 'custom'
export type ThemeMode = 'light' | 'dark' | 'auto'

export interface ThemeOption {
  /** CSS data-theme attribute value. */
  id: string
  /** Short display label. */
  label: string
  /** Family this variant belongs to. */
  family: ThemeFamily
  /** Resolved mode. */
  mode: 'light' | 'dark'
  /** Optional sub-flavor label — Catppuccin flavor, GitHub contrast, Gruvbox contrast. */
  variant?: string
}

export const THEMES: ThemeOption[] = [
  // --- Apple (macOS system palette — the default) ----------------------
  { id: 'apple-light', label: 'Light', family: 'apple', mode: 'light' },
  { id: 'apple-dark', label: 'Dark', family: 'apple', mode: 'dark' },

  // --- Sage (ours: quiet greys, one green) ------------------------------
  { id: 'sage-light', label: 'Light', family: 'sage', mode: 'light' },
  { id: 'sage-dark', label: 'Dark', family: 'sage', mode: 'dark' },

  // --- Gruvbox Material -------------------------------------------------
  { id: 'light-hard', label: 'Gruvbox · Hard', family: 'gruvbox', mode: 'light', variant: 'hard' },
  { id: 'light-medium', label: 'Gruvbox · Medium', family: 'gruvbox', mode: 'light', variant: 'medium' },
  { id: 'light-soft', label: 'Gruvbox · Soft', family: 'gruvbox', mode: 'light', variant: 'soft' },
  { id: 'dark-hard', label: 'Gruvbox · Hard', family: 'gruvbox', mode: 'dark', variant: 'hard' },
  { id: 'dark-medium', label: 'Gruvbox · Medium', family: 'gruvbox', mode: 'dark', variant: 'medium' },
  { id: 'dark-soft', label: 'Gruvbox · Soft', family: 'gruvbox', mode: 'dark', variant: 'soft' },

  // --- Catppuccin -------------------------------------------------------
  { id: 'catppuccin-latte', label: 'Latte', family: 'catppuccin', mode: 'light', variant: 'latte' },
  { id: 'catppuccin-frappe', label: 'Frappé', family: 'catppuccin', mode: 'dark', variant: 'frappe' },
  { id: 'catppuccin-macchiato', label: 'Macchiato', family: 'catppuccin', mode: 'dark', variant: 'macchiato' },
  { id: 'catppuccin-mocha', label: 'Mocha', family: 'catppuccin', mode: 'dark', variant: 'mocha' },

  // --- GitHub (projekt0n/github-nvim-theme) ----------------------------
  { id: 'github-light', label: 'Light', family: 'github', mode: 'light', variant: 'default' },
  {
    id: 'github-light-high-contrast',
    label: 'Light · High Contrast',
    family: 'github',
    mode: 'light',
    variant: 'high-contrast'
  },
  { id: 'github-dark', label: 'Dark', family: 'github', mode: 'dark', variant: 'default' },
  {
    id: 'github-dark-dimmed',
    label: 'Dark · Dimmed',
    family: 'github',
    mode: 'dark',
    variant: 'dimmed'
  },
  {
    id: 'github-dark-high-contrast',
    label: 'Dark · High Contrast',
    family: 'github',
    mode: 'dark',
    variant: 'high-contrast'
  },

  // --- Solarized (ethanschoonover.com/solarized) ----------------------
  { id: 'solarized-light', label: 'Light', family: 'solarized', mode: 'light' },
  { id: 'solarized-dark', label: 'Dark', family: 'solarized', mode: 'dark' },

  // --- One (Atom One Light / One Dark) --------------------------------
  { id: 'one-light', label: 'Light', family: 'one', mode: 'light' },
  { id: 'one-dark', label: 'Dark', family: 'one', mode: 'dark' },

  // --- Nord (arcticicestudio) -----------------------------------------
  { id: 'nord-light', label: 'Light', family: 'nord', mode: 'light' },
  { id: 'nord-dark', label: 'Dark', family: 'nord', mode: 'dark' },

  // --- Tokyo Night (enkia) --------------------------------------------
  { id: 'tokyo-night-day', label: 'Day', family: 'tokyo-night', mode: 'light' },
  { id: 'tokyo-night-storm', label: 'Storm', family: 'tokyo-night', mode: 'dark' },

  // --- Kanagawa (rebelot/kanagawa.nvim) -------------------------------
  // Inspired by Hokusai's "The Great Wave off Kanagawa". Wave is the warm
  // default dark, Dragon a darker/cooler dark, Paper Ink a custom muted
  // variant with a very dark purple canvas, Lotus the light variant.
  { id: 'kanagawa-wave', label: 'Wave', family: 'kanagawa', mode: 'dark', variant: 'wave' },
  { id: 'kanagawa-dragon', label: 'Dragon', family: 'kanagawa', mode: 'dark', variant: 'dragon' },
  { id: 'kanagawa-paper-ink', label: 'Paper Ink (Custom)', family: 'kanagawa', mode: 'dark', variant: 'paper-ink' },
  { id: 'kanagawa-lotus', label: 'Lotus', family: 'kanagawa', mode: 'light', variant: 'lotus' },

  // --- Black Metal (metalelf0/black-metal-theme-neovim) ---------------
  // Monochrome: true-black background, soft grey text, a single muted
  // teal accent. The dark variant follows the repo's default (bathory).
  { id: 'black-metal', label: 'Black', family: 'black-metal', mode: 'dark' },
  { id: 'black-metal-day', label: 'Day', family: 'black-metal', mode: 'light' },

  // --- Rosé Pine (rose-pine/neovim) -----------------------------------
  // "All natural pine, faux fur and a bit of soho vibes." Main + Moon are the
  // two dark variants; Dawn is the light one.
  { id: 'rose-pine-main', label: 'Rosé Pine', family: 'rose-pine', mode: 'dark', variant: 'main' },
  { id: 'rose-pine-moon', label: 'Moon', family: 'rose-pine', mode: 'dark', variant: 'moon' },
  { id: 'rose-pine-dawn', label: 'Dawn', family: 'rose-pine', mode: 'light', variant: 'dawn' }
]

export const DEFAULT_THEME_ID = 'dark-hard'

export function findTheme(id: string): ThemeOption {
  return THEMES.find((t) => t.id === id) ?? THEMES[1] // fallback: light-medium
}

/**
 * Given a family and a system preference, pick a sensible default variant.
 * Used when the user selects "auto" — we pick the light or dark flavor of
 * the active family that feels most like its canonical default.
 */
export function resolveAuto(
  family: ThemeFamily,
  prefersDark: boolean,
  /** Optional current theme id. When provided we try to keep the user's
   *  variant choice (e.g. "medium" for gruvbox) across system mode flips
   *  instead of always snapping to the canonical default. */
  currentThemeId?: string
): string {
  const targetMode: 'light' | 'dark' = prefersDark ? 'dark' : 'light'

  // Carry the variant across modes when possible: a user who picked
  // Gruvbox · Hard in light mode should stay on Hard when the system
  // flips to dark instead of being yanked back to Medium.
  if (currentThemeId) {
    const current = THEMES.find((t) => t.id === currentThemeId)
    if (current && current.family === family && current.variant) {
      const sameVariant = THEMES.find(
        (t) =>
          t.family === family && t.mode === targetMode && t.variant === current.variant
      )
      if (sameVariant) return sameVariant.id
    }
  }

  if (family === 'apple') {
    return targetMode === 'dark' ? 'apple-dark' : 'apple-light'
  }
  if (family === 'sage') {
    return targetMode === 'dark' ? 'sage-dark' : 'sage-light'
  }
  if (family === 'gruvbox') {
    return targetMode === 'dark' ? 'dark-medium' : 'light-medium'
  }
  if (family === 'catppuccin') {
    return targetMode === 'dark' ? 'catppuccin-mocha' : 'catppuccin-latte'
  }
  if (family === 'solarized') {
    return targetMode === 'dark' ? 'solarized-dark' : 'solarized-light'
  }
  if (family === 'one') {
    return targetMode === 'dark' ? 'one-dark' : 'one-light'
  }
  if (family === 'nord') {
    return targetMode === 'dark' ? 'nord-dark' : 'nord-light'
  }
  if (family === 'tokyo-night') {
    return targetMode === 'dark' ? 'tokyo-night-storm' : 'tokyo-night-day'
  }
  if (family === 'kanagawa') {
    return targetMode === 'dark' ? 'kanagawa-wave' : 'kanagawa-lotus'
  }
  if (family === 'black-metal') {
    return targetMode === 'dark' ? 'black-metal' : 'black-metal-day'
  }
  if (family === 'rose-pine') {
    return targetMode === 'dark' ? 'rose-pine-main' : 'rose-pine-dawn'
  }
  // github
  return targetMode === 'dark' ? 'github-dark' : 'github-light'
}

/** The Themes picker's ranking. Each field is scored on its own, so a query
 *  that names a family together with its mode or flavor ("apple light",
 *  "gruvbox dark hard") matched none of them and the list came up empty. The
 *  last field reads a row as one phrase, family first, the way people say it. */
export function rankThemes(query: string, themes: readonly ThemeOption[] = THEMES): ThemeOption[] {
  return rankItems([...themes], query, [
    { get: (t) => t.label, weight: 1 },
    { get: (t) => t.family, weight: 0.9 },
    { get: (t) => t.variant, weight: 0.6 },
    {
      get: (t) => [t.family.replace(/-/g, ' '), t.mode, t.variant, t.label].filter(Boolean).join(' '),
      weight: 0.8
    }
  ])
}
