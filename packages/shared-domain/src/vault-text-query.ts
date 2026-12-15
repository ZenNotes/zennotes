/** Parse filters only at token boundaries. Quoting the entire search text
 * requests a phrase, so a literal "tag:..." can still be searched for. */
export function parseVaultTextQuery(input: string) {
  const paths: string[] = []
  const tags: string[] = []
  const rest = input.trim().replace(/(?:^|\s)(?:(path|tag):(?:"([^"]+)"|([^\s"]+))|"[^"]*")(?=\s|$)/gi,
    (match, field, quoted, token) => {
      if (!field) return match
      const value = (quoted ?? token).trim().toLowerCase()
      if (field.toLowerCase() === 'path') paths.push(value)
      else tags.push(value.replace(/^#/, ''))
      return ''
    }).trim()
  const phrase = /^"([^"]+)"$/.exec(rest)?.[1]
  const text = phrase ?? rest
  const literal = phrase?.toLowerCase()
  return {
    text,
    filtered: !!(paths.length || tags.length || literal),
    hasTags: tags.length > 0,
    matchesPath: (path: string) => paths.every((part) => path.toLowerCase().includes(part)),
    matchesTags: (values: string[]) => tags.every((tag) => values.some((v) => v.toLowerCase() === tag)),
    matchesLine: (line: string) => !literal || line.toLowerCase().includes(literal)
  }
}
