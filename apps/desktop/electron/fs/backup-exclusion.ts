import { spawn } from 'node:child_process'

type Run = (
  command: string,
  args: string[],
  options: { stdio: 'ignore'; shell: false },
) => { once(event: 'error' | 'exit', listener: (code?: number | null) => void): unknown }

/**
 * Keeps folders of owner-only secrets (the account token, the service owner
 * key) out of Time Machine, so a backup disk never holds a copy. `tmutil
 * addexclusion` without `-p` sets a sticky attribute on the folder itself:
 * files renamed into it later stay excluded, and no administrator rights are
 * needed. Once per folder per launch; macOS only. Best effort: a failure is
 * logged with the folder's name, and the secret is still written.
 */
export function backupExcluder(
  platform: NodeJS.Platform,
  log: (message: string) => void,
  run: Run = spawn,
): (dir: string) => void {
  const asked = new Set<string>()
  return (dir) => {
    if (platform !== 'darwin' || asked.has(dir)) return
    asked.add(dir)
    const name = dir.split('/').pop() ?? dir
    const failed = () => log(`could not exclude ${name} from Time Machine`)
    try {
      const child = run('/usr/bin/tmutil', ['addexclusion', dir], { stdio: 'ignore', shell: false })
      child.once('error', failed)
      child.once('exit', (code) => {
        if (code !== 0) failed()
      })
    } catch {
      failed()
    }
  }
}
