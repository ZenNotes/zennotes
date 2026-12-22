// Which side of an aliased `[[a|b]]` wikilink names the note (#1189).
// `target-alias` (the default) is Obsidian's `[[target|label]]`;
// `alias-target` is the `[[label|target]]` order GitLab and Gollum wikis
// write, so a vault that is also published as one of those wikis follows its
// links in both places. Embeds (`![[file|300]]`) keep the file first either
// way: what follows their pipe is a size hint or caption, never the file.
//
// The order belongs to the vault, not to the app: one person can keep a
// GitLab wiki and an Obsidian vault side by side, and everyone who opens the
// wiki needs the same order. So it is stored in `.zennotes/vault.json` as
// `links.wikilinkOrder`, and only when it is not the default, so an untouched
// vault.json never grows the key.
//
// Desktop main, the phones' portable vault and the renderer import these
// helpers. Change them together.

export type WikilinkOrder = 'target-alias' | 'alias-target'

export const DEFAULT_WIKILINK_ORDER: WikilinkOrder = 'target-alias'

export function normalizeWikilinkOrder(value: unknown): WikilinkOrder {
  return value === 'alias-target' ? 'alias-target' : DEFAULT_WIKILINK_ORDER
}

/** vault.json's `links` through a settings round trip. Undefined when every
 *  link setting is at its default, so the key is left out of the file. The
 *  object exists so later link settings can land beside the order. */
export function normalizeLinkSettings(
  raw: unknown
): { wikilinkOrder: 'alias-target' } | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const order = normalizeWikilinkOrder((raw as { wikilinkOrder?: unknown }).wikilinkOrder)
  return order === 'alias-target' ? { wikilinkOrder: order } : undefined
}

/** Settings as a server is sent them. The default order is stored as no key
 *  at all, which a server cannot tell from an app that does not know the key;
 *  so `links` is always sent, `{}` at the default, and a server that finds it
 *  missing keeps the order it has (the shape of `sayOneLine`). */
export function sayLinks<T extends { links?: { wikilinkOrder?: WikilinkOrder } }>(settings: T): T {
  return { ...settings, links: settings.links ?? {} }
}

/** The order in effect for a vault's settings (as read off vault.json,
 *  normalized or not). */
export function resolveWikilinkOrder(
  settings: { links?: unknown } | null | undefined
): WikilinkOrder {
  const links = settings?.links
  if (!links || typeof links !== 'object') return DEFAULT_WIKILINK_ORDER
  return normalizeWikilinkOrder((links as { wikilinkOrder?: unknown }).wikilinkOrder)
}

/** Split the two sides of a wikilink into the note it names and the text it
 *  shows. `second` is what follows the pipe, absent for `[[note]]`. An embed
 *  keeps the file first in both orders. */
export function orderWikilinkParts(
  first: string,
  second: string | undefined,
  order: WikilinkOrder,
  embed = false
): { target: string; label: string } {
  if (second == null) return { target: first, label: first }
  if (order === 'alias-target' && !embed) return { target: second, label: first }
  return { target: first, label: second }
}
