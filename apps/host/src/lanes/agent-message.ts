const escaped: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const decoded: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' }
const close = '\n</phosphor-agent-message>'

export function formatAgentMessage(from: string, body: string, createdByAsking?: true): string {
  const sender = from.replace(/[&<>"]/g, (c) => escaped[c]!)
  const text = body.replace(/[&<>]/g, (c) => escaped[c]!)
  const authority = createdByAsking ? 'creator' : 'none'
  return `<phosphor-agent-message from="${sender}" authority="${authority}">\n${text}${close}`
}

/** For lane titles only. The prompt delivered to pi retains its escaped frame. */
export function agentMessageBody(prompt: string): string {
  if (!prompt.endsWith(close)) return prompt
  const body =
    /^<phosphor-agent-message from="[^"<>]+" authority="(?:creator|none)">\n([^<>]*)$/.exec(
      prompt.slice(0, -close.length),
    )?.[1]
  return body === undefined
    ? prompt
    : body.replace(/&(?:amp|lt|gt);/g, (entity) => decoded[entity]!)
}
