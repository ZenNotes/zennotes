/**
 * Fit what the client says to the terminal it is said in.
 *
 * The client's sentences are long, and each is printed as one line. A
 * terminal breaks a line that is too long wherever the edge falls, in the
 * middle of a word as readily as between two. So, on a terminal, lines are
 * broken here first, between words.
 *
 * Only on a terminal. Output that is piped, kept in a file or read by an
 * agent is left as it is: one sentence, one line, for whatever searches it.
 *
 * A command is never broken. Text selected across two lines pastes as two
 * lines, and a shell runs the first as soon as it arrives. A command that
 * ends a line ("Sync it with: zn-cloud sync <folder>") moves to a line of its
 * own when it does not fit, and stays whole there even when it is wider than
 * the terminal, which then folds it without putting a line break in it.
 */

/** The narrowest terminal worth breaking lines for. */
const NARROWEST = 40

/** The width to wrap to, or null for "leave it": not a terminal, or one too narrow to help. */
export function terminalWidth(stream: { isTTY?: boolean; columns?: number } | undefined): number | null {
  if (!stream?.isTTY) return null
  const columns = stream.columns
  if (typeof columns !== 'number' || !Number.isFinite(columns) || columns < NARROWEST) return null
  // One short of the edge: a line that reaches it exactly is folded by some terminals.
  return Math.floor(columns) - 1
}

export function wrapForTerminal(text: string, width: number | null): string {
  if (width === null) return text
  return text
    .split('\n')
    .map((line) => wrapLine(line, width))
    .join('\n')
}

function wrapLine(line: string, width: number): string {
  if (line.length <= width) return line
  const indent = /^\s*/.exec(line)![0]
  const body = line.slice(indent.length)
  // A command on a line of its own is set in from the margin. A sentence may
  // begin with the program's name too ("zn-cloud 2.96.0: sync a ..."), and
  // that one is a sentence.
  if (indent !== '' && body.startsWith('zn-cloud ')) return line

  // A line in two columns ("  --watch    Keep syncing until stopped", a file
  // and what is said about it): the lines it becomes start under the second.
  // Not when that would leave less than half the width to write in.
  const columns = /^(\s+\S.*?\s{2,})\S/.exec(line)
  const hang = columns && columns[1]!.length <= width / 2 ? ' '.repeat(columns[1]!.length) : indent

  // A command that ends the line, after a colon.
  const colon = /: +(?=zn-cloud )/.exec(body)
  const prose = colon ? body.slice(0, colon.index + 1) : body
  const command = colon ? body.slice(colon.index + colon[0].length) : null

  const lines: string[] = []
  let current = ''
  for (const unit of units(prose)) {
    if (current === '') current = indent + unit.text
    // The gap the line had is kept where the line is not broken: two spaces
    // set a file's name apart from what is said about it.
    else if (current.length + unit.gap.length + unit.text.length <= width) current += unit.gap + unit.text
    else {
      lines.push(current)
      current = hang + unit.text
    }
  }
  if (command !== null) {
    const gap = colon![0].slice(1)
    if (current !== '' && current.length + gap.length + command.length <= width) current += gap + command
    else {
      if (current !== '') lines.push(current)
      current = `${hang}  ${command}`
    }
  }
  if (current !== '') lines.push(current)
  return lines.join('\n')
}

/**
 * The pieces a line may be broken between: words, with two exceptions that
 * stay in one piece. Whatever is between backticks is a command or a name.
 * And `zn-cloud` keeps the word after it, so a line never ends on the
 * program's name with what to run on the next.
 */
function units(text: string): Array<{ gap: string; text: string }> {
  // Words, each with the space that came before it.
  const words: Array<{ gap: string; text: string }> = []
  for (const match of text.matchAll(/(\s*)(\S+)/g)) words.push({ gap: match[1]!, text: match[2]! })

  const pieces: Array<{ gap: string; text: string }> = []
  const ticks = (value: string): number => value.split('`').length - 1
  for (let index = 0; index < words.length; index++) {
    const piece = { ...words[index]! }
    const takeNext = (): void => {
      const next = words[++index]!
      piece.text += next.gap + next.text
    }
    if (ticks(piece.text) % 2 === 1) {
      while (index + 1 < words.length && ticks(piece.text) % 2 === 1) takeNext()
    } else if (/(^|[("“])zn-cloud$/.test(piece.text) && index + 1 < words.length) {
      takeNext()
    }
    pieces.push(piece)
  }
  return pieces
}
