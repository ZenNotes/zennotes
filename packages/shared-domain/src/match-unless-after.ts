/**
 * Every match of `re` (a global pattern) that does not directly follow a
 * character `before` accepts: what `(?<!…)` in front of the pattern would
 * find, one position at a time.
 *
 * Safari learned lookbehind in 16.4. An older WebKit refuses to parse the
 * whole file that holds one, so on iOS 15 a single `(?<!` leaves the app a
 * blank screen (zennotesios#136). No source here may use it;
 * regex-lookbehind.test.ts checks.
 */
export function matchUnlessAfter(text: string, re: RegExp, before: RegExp): RegExpExecArray[] {
  const found: RegExpExecArray[] = []
  re.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    if (match.index > 0 && before.test(text[match.index - 1])) {
      re.lastIndex = match.index + 1
      continue
    }
    found.push(match)
  }
  return found
}
