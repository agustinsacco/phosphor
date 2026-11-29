/**
 * The user-session variables a Linux Host command needs to reach the systemd
 * user manager (`systemctl --user`, `systemd-run --user`): the runtime folder
 * or the session bus. The Host's updater handoff and Desktop's service setup
 * both pass exactly these.
 */
export const USER_SESSION_ENV = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'] as const

/** The account and locale variables service setup inherits; never Electron's own. */
const SETUP_BASE_ENV = ['USER', 'LOGNAME', 'LANG', 'TMPDIR'] as const

/** Desktop's environment for `phosphor setup --local`, before HOME, PATH and the XDG roots. */
export function serviceSetupEnv(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): Record<string, string> {
  const names = platform === 'linux' ? [...SETUP_BASE_ENV, ...USER_SESSION_ENV] : SETUP_BASE_ENV
  return Object.fromEntries(names.flatMap((name) => (env[name] ? [[name, env[name]]] : [])))
}
