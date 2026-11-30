import type { ReactNode } from 'react'

/**
 * The status strip: every readout, one line under the box, each opening the popover it
 * always had. A draft starting with `!` takes the line over to explain itself; an empty
 * field lends its right end to the cheat sheet that used to crowd the placeholder. With
 * `readouts` null (the phone's options sheet holds them) only that explanation shows.
 */
export function ComposerStatus({
  readouts,
  provider,
  text,
  busy,
  shell,
  remote,
}: {
  readouts: ReactNode | null
  provider: string | undefined
  text: string
  busy: boolean
  shell: boolean
  remote: boolean
}): React.JSX.Element | null {
  const shellHelp = !busy && shell && text.startsWith('!')
  if (readouts === null && !shellHelp) return null
  return (
    <div className="composer-status text-text-tertiary @container flex min-h-6 flex-wrap items-center gap-x-3 gap-y-0.5 px-2 pt-1.5 text-sm">
      {shellHelp ? (
        <span className="text-text-secondary">
          <span className="font-mono">!cmd</span> runs in {remote ? "the Host's" : 'your'} shell and
          enters context on the next prompt · <span className="font-mono">!!cmd</span> keeps the
          output out of context
        </span>
      ) : (
        <>
          {readouts}
          {provider && (
            <span className="truncate font-mono" data-tooltip={`Served by ${provider}`}>
              {provider}
            </span>
          )}
          {/* Yields before it wraps: it fills what the readouts leave and
              truncates, and a strip narrower than 36rem drops it. */}
          {text === '' && !busy && (
            <span className="@xl:inline ml-auto hidden min-w-0 flex-1 basis-0 truncate text-right">
              <span className="font-mono">/</span> commands · <span className="font-mono">@</span>{' '}
              files
              {shell && (
                <>
                  {' '}
                  · <span className="font-mono">!</span> shell
                </>
              )}
            </span>
          )}
        </>
      )}
    </div>
  )
}
