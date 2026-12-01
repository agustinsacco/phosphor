import { localMachineName } from '@/lib/localMachine'

/**
 * The common ways the Phosphor service setup fails, read from the installer's
 * own text: what went wrong in plain words and what the user can do. The one
 * home for this mapping; anything it does not know keeps the installer's text.
 */
export interface InstallFailureCause {
  cause: string
  fix: string
  /** The fix ends with restarting Phosphor, so the card offers **Restart Phosphor**. */
  restart: boolean
}

const causes = (): readonly (InstallFailureCause & { match: RegExp })[] => [
  {
    // Before the network matcher: an unpublished asset is not a connection problem.
    match: /Release not found|No Phosphor service release/i,
    cause: `No Phosphor service release for ${localMachineName()} yet.`,
    fix: 'Nothing to fix on your side. Phosphor checks again later, and a Phosphor update may bring one.',
    restart: false,
  },
  {
    match: /env: [‘'"]?node[’'"]?: No such file|\bnode: (command )?not found|spawn node ENOENT/i,
    cause:
      'pi can’t find Node.js in the service’s environment. The service doesn’t load your shell setup, so Node installed through fnm or nvm isn’t on its PATH.',
    fix: 'Install Node somewhere stable (a system package, or ~/.local/bin), or point pi at an absolute Node path. Then restart Phosphor.',
    restart: true,
  },
  {
    match: /Install pi to set up|spawn pi ENOENT|\bpi: (command )?not found/i,
    cause: 'The Phosphor service can’t find pi, the coding agent it runs your lanes with.',
    fix: 'Install pi (npm i -g @earendil-works/pi-coding-agent) somewhere on a standard PATH. Then restart Phosphor.',
    restart: true,
  },
  {
    match:
      /systemd user service manager is unavailable|systemctl --user|Failed to connect to (the )?bus|DBUS_SESSION_BUS_ADDRESS|XDG_RUNTIME_DIR/i,
    cause:
      'Linux gave Phosphor no user session to run the service in (systemctl --user can’t reach your user manager).',
    fix: 'Run loginctl enable-linger $USER in a terminal, log out and back in, then restart Phosphor.',
    restart: true,
  },
  {
    match:
      /keyring|keychain|secret service|org\.freedesktop\.secrets|protected storage|safeStorage/i,
    cause:
      'Your keychain or keyring is locked or missing, so Phosphor can’t keep the key it pairs the service with.',
    fix: 'Unlock your keychain or keyring (on Linux, install and unlock GNOME Keyring or KWallet). Then restart Phosphor.',
    restart: true,
  },
  {
    match:
      /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|getaddrinfo|socket hang up|network|download failed/i,
    cause: 'Phosphor couldn’t download the Phosphor service release.',
    fix: 'Check your internet connection or proxy. Phosphor tries again later; restart Phosphor to try now.',
    restart: true,
  },
]

/** The cause and fix for an installer message, or null when it is not one of the known causes. */
export function installFailureCause(detail: string): InstallFailureCause | null {
  const found = causes().find((entry) => entry.match.test(detail))
  return found ? { cause: found.cause, fix: found.fix, restart: found.restart } : null
}
