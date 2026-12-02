/** A page cursor; older Hosts put a `lane.resume` command in `next` after a fork, clone or rewind. */
export const isPageCursor = (next: string) => /^[A-Za-z0-9_-]{1,256}$/.test(next)

/** Continuation for shell and agent output. The input is argv, never shell text. */
export function continuationHint(args: readonly string[], next: string) {
  const end = optionsEnd(args)
  const flags = args.slice(0, end)
  const previous = flags.findIndex((s) => s === '--page' || s.startsWith('--page='))
  if (previous >= 0) flags.splice(previous, flags[previous] === '--page' ? 2 : 1)
  const argv = [...flags, '--page', next, ...args.slice(end)]
  const hint = argv.join(' ')
  return argv.every((s) => /^[\w.,:/=-]+$/.test(s)) && Buffer.byteLength(hint) <= 2048
    ? `\nMore: phosphor ${hint}`
    : `\nMore: repeat the same arguments with --page ${next}`
}

export function optionsEnd(args: readonly string[]) {
  const end = args.indexOf('--')
  return end < 0 ? args.length : end
}
