/**
 * `machine.exec` output as plain data: terminal escape sequences and control
 * characters are dropped, except newline and tab; a carriage return ends a line.
 */

const ESC = 0x1b
const BEL = 0x07

/** The index of an escape sequence's last character, starting at its ESC. */
function escapeEnd(text: string, at: number): number {
  const kind = text[at + 1]
  let end = at + 2
  if (kind === '[') {
    // CSI: parameters and intermediates, then one final byte 0x40–0x7e.
    while (end < text.length && !(text.charCodeAt(end) >= 0x40 && text.charCodeAt(end) <= 0x7e))
      end++
    return end
  }
  if (kind === ']' || kind === 'P' || kind === '_' || kind === '^') {
    // OSC and string sequences: up to BEL or ESC \.
    while (end < text.length && text.charCodeAt(end) !== BEL) {
      if (text.charCodeAt(end) === ESC && text[end + 1] === '\\') return end + 1
      end++
    }
    return end
  }
  return at + 1
}

function dropped(code: number): boolean {
  return (code < 0x20 && code !== 0x0a && code !== 0x09) || (code >= 0x7f && code < 0xa0)
}

export function plainText(text: string): string {
  const out: string[] = []
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === ESC) i = escapeEnd(text, i)
    else if (code === 0x0d) {
      if (text.charCodeAt(i + 1) !== 0x0a) out.push('\n')
    } else if (!dropped(code)) out.push(text[i]!)
  }
  return out.join('')
}
