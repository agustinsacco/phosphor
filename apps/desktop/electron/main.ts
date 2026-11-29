import { app, BrowserWindow, shell, dialog, protocol, screen } from 'electron'
import { hasPendingRoutineWork } from './routines'
import { configureShutdownApproval, shutdownApproval } from './shutdown-approval'
import { routinesKeepRunning } from './routines/background'
import { adoptLegacyUserData } from './adopt-user-data'
import { join } from 'node:path'
import { existsSync, renameSync } from 'node:fs'
import { registerIpcHandlers } from './ipc'
import { registry } from './registry'
import { ptyManager } from './pty/pty-manager'
import { disposeMcpConnections } from './pi/mcp-inspection'
import { disposePackageJobs } from './pi/packages'
import { preparePiConfig } from './pi/session-launch'
import { configureLinuxKeyring } from './account/keyring'
import {
  applyThemeSource,
  applyZoom,
  backgroundFor,
  hideWindowsForE2E,
  overlayFor,
} from './window-chrome'
import { getPrefs, getWritingPrefs } from './store'
import { applySpellcheck } from './writing/runtime'
import { initDebugLog, log } from './debug-log'
import { artifactScheme, registerArtifactProtocol } from './artifacts/artifact-protocol'
import { fileScheme, isFrameEscape, registerFileProtocol } from './fs/file-protocol'
import { externalUrl, isAppNavigation } from './external-links'
import { installPermissionPolicy } from './voice/permissions'
import { devRendererUrl } from './dev-renderer-url'
import { startServices, stopServices } from './startup'
import {
  showRestored,
  trackWindowState,
  windowPlacement,
  windowPositionSupported,
} from './window-state'
import { quitLaunchGate } from './local-machine/launch-gate'
import { decideLocalRuntime } from './local-machine/launch'
import { inAppReadOnly } from './local-machine/mode'
import { serviceLanesRunning, serviceQuitOptions } from './app/quit'

const rendererUrl = devRendererUrl(process.env, app.isPackaged)
const isDev = rendererUrl !== undefined

// Brand identity when running unpackaged (`npm run dev`): packaged builds get
// name + icon from electron-builder (productName / build/icon.*), but a dev
// run is the stock Electron.app, so macOS shows the Electron dock icon and
// the switcher says "Electron". The dock icon is fixable at runtime; the
// menu-bar/switcher *title* is read from Electron.app's Info.plist and is not
// — only a packaged build shows "Phosphor" there.
app.setName('Phosphor')

// The app was named "pidex" until 2026-09-08, and Electron derives the
// userData directory from the app name — so every existing install keeps its
// prefs, drafts and window state in ".../pidex". Adopt that directory once,
// by rename (same volume, atomic), only when the new one does not exist yet.
// Must run before ANYTHING resolves 'userData'; electron/store.ts constructs
// its store lazily for exactly this kind of pre-ready adjustment.
adoptLegacyUserData({
  userData: () => app.getPath('userData'),
  isPackaged: app.isPackaged,
  testUserData: process.env.PHOSPHOR_TEST_USER_DATA,
  exists: existsSync,
  rename: renameSync,
})
// Inset artwork on macOS (the dock applies no margin of its own, and the
// full-bleed icon.png rendered larger than every neighbouring icon); linux
// window/taskbar slots want the full-bleed tile.
const devIcon = !app.isPackaged
  ? join(app.getAppPath(), process.platform === 'darwin' ? 'build/icon-dock.png' : 'build/icon.png')
  : undefined

// E2E runs must never touch the developer's real prefs. Tests that need
// state to survive a relaunch (e.g. "reopens the last session") pin the
// directory explicitly; everything else gets a per-pid scratch dir. Gated on
// packaging so the env var cannot redirect a shipped app's user data
// (see ipc/pi-session-handlers.ts:piStubPath).
if (!app.isPackaged && process.env.PHOSPHOR_TEST_USER_DATA) {
  const dir =
    process.env.PHOSPHOR_TEST_USER_DATA !== '1'
      ? process.env.PHOSPHOR_TEST_USER_DATA
      : join(app.getPath('temp'), `phosphor-e2e-${process.pid}`)
  app.setPath('userData', dir)
  // The debug log too: logs live outside userData, and a suite's ~1,800 stub
  // spawns otherwise rotate the real log within hours, erasing the evidence
  // (pi's argv, budget compactions) of the sessions it was meant to explain.
  app.setAppLogsPath(join(dir, 'logs'))
  // Downloads and PDF exports land in the scratch dir, never the user's Downloads folder.
  app.setPath('downloads', join(dir, 'Downloads'))
}

// Chromium reads password-store before ready. Logging waits for the log to open.
configureLinuxKeyring(app.commandLine, (message) => {
  void app.whenReady().then(() => setImmediate(() => log('account', message)))
})

function savedWindowPlacement() {
  const primary = screen.getPrimaryDisplay()
  const areas = [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)]
  return windowPlacement(
    app.getPath('userData'),
    areas.map((d) => d.workArea),
    windowPositionSupported(
      process.platform,
      process.platform === 'linux' ? app.commandLine.getSwitchValue('ozone-platform') : '',
      process.env,
    ),
  )
}

function createWindow(): BrowserWindow {
  const place = savedWindowPlacement()
  const window = new BrowserWindow({
    ...place.bounds,
    show: false,
    // Frameless on every platform. The sidebar and chat header already reserve
    // a 44px drag strip for macOS's traffic lights; leaving Linux on
    // 'default' stacked a native title bar AND a menu bar on top of that strip,
    // so a third of the window height was chrome. Linux gets no traffic
    // lights, so Electron draws the controls via the Window Controls Overlay
    // at the same 44px height the strip reserves.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: overlayFor(getPrefs().theme) }),
    // The in-window menu bar duplicated shortcuts already in the palette and
    // cost another row of chrome; Alt still reveals it on Linux.
    autoHideMenuBar: process.platform !== 'darwin',
    backgroundColor: backgroundFor(getPrefs().theme),
    // Window/taskbar icon for unpackaged linux runs (packaged linux resolves
    // it from the desktop entry; macOS ignores this option).
    ...(devIcon && process.platform === 'linux' ? { icon: devIcon } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Preload applies the saved preference before the document's first paint.
      additionalArguments: [`--phosphor-theme=${getPrefs().theme}`],
      // Required whenever the window stays unmapped; see hideWindowsForE2E.
      ...(hideWindowsForE2E() ? { backgroundThrottling: false } : {}),
    },
  })

  trackWindowState(window, app.getPath('userData'))
  window.on('ready-to-show', () => {
    if (!hideWindowsForE2E()) showRestored(window, place.maximized)
  })

  window.on('close', (event) => {
    if (
      !quitComplete &&
      process.platform !== 'darwin' &&
      BrowserWindow.getAllWindows().length === 1 &&
      !routinesKeepRunning()
    ) {
      event.preventDefault()
      app.quit() // Ask before destroying the final renderer, so Cancel really preserves it.
    }
  })

  // Chromium resets the zoom factor on every navigation, so the stored UI
  // scale has to be re-applied per load — not once at creation, or an HMR
  // reload (or the packaged app's first paint) silently snaps back to 100%.
  window.webContents.on('did-finish-load', () => applyZoom(getPrefs().fonts.uiScale))

  // External links open in the default browser, never inside the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    const external = externalUrl(url)
    if (external) void shell.openExternal(external)
    return { action: 'deny' }
  })

  // Same rule for a link that tries to replace this document instead of
  // opening a window (a plain anchor, a middle-click). The window has one
  // document and no routes, so navigating away is never recoverable in-app.
  window.webContents.on('will-navigate', (event, url) => {
    if (isAppNavigation(url, window.webContents.getURL())) return
    event.preventDefault()
    const external = externalUrl(url)
    if (external) void shell.openExternal(external)
  })

  // An embedded document (a previewed workspace page, an artifact) must not
  // navigate its own frame onto the web. index.html's frame-src refuses that
  // today; this holds regardless of that policy. See isFrameEscape.
  window.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && isFrameEscape(event.url)) event.preventDefault()
  })

  if (rendererUrl !== undefined) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }

  return window
}

/**
 * One Phosphor per machine.
 *
 * Two instances would each own a copy of the session registry, so they would
 * race each other over the same session files. Focusing the existing window is
 * also what a user expects from relaunching.
 *
 * E2E launches deliberately opt out: Playwright drives several app instances,
 * and the lock would make the second one exit instead of starting.
 */
// Must precede app.whenReady(): privileged scheme registration is only read
// during Chromium's startup. ONE call with every scheme — Electron honours only
// one, so a second call would silently drop the first's schemes. See
// artifacts/artifact-protocol.ts and fs/file-protocol.ts.
protocol.registerSchemesAsPrivileged([artifactScheme, fileScheme])

const singleInstance =
  !app.isPackaged && process.env.PHOSPHOR_TEST_USER_DATA ? true : app.requestSingleInstanceLock()

if (!singleInstance) {
  // Say so. `npm run dev` against an already-running installed Phosphor exits
  // here with no window and no message — electron-vite prints "starting
  // electron app..." and then nothing forever, which reads as a broken build
  // rather than a lock. That silence cost a debugging session; the workaround
  // is a separate profile via PHOSPHOR_TEST_USER_DATA.
  // Dev only: for a packaged app a second launch is the normal "focus the
  // existing window" path, and the debug log is not open yet here anyway.
  if (!app.isPackaged) {
    console.error(
      'Phosphor is already running, so this instance exited. ' +
        'For a second instance during development, set PHOSPHOR_TEST_USER_DATA to a scratch directory.',
    )
  }
  app.quit()
} else {
  // A second launch focuses Phosphor only once This Mac's runtime is decided:
  // a window opened while the gate migrates would resume an in-app session.
  let runtimeDecided: () => void = () => {}
  const decided = new Promise<void>((resolve) => (runtimeDecided = resolve))
  app.on('second-instance', () => {
    void decided.then(() => {
      const existing = BrowserWindow.getAllWindows()[0] ?? createWindow()
      if (existing.isMinimized()) existing.restore()
      existing.show()
      existing.focus()
    })
  })

  app.whenReady().then(async () => {
    // First thing after ready: anything that throws below should land in the
    // log rather than only in a terminal nobody was attached to.
    initDebugLog()
    if (devIcon && process.platform === 'darwin') {
      app.dock?.setIcon(devIcon)
    }
    registerArtifactProtocol()
    registerFileProtocol()
    installPermissionPolicy()
    // Before the first window: artifact iframes read Chromium's scheme, not
    // the app's theme class, so this has to be right at first paint.
    applyThemeSource(getPrefs().theme)
    // Settings → Writing → Check spelling. Chromium's default is on.
    applySpellcheck(getWritingPrefs().spellcheck)
    registerIpcHandlers()
    // Once per process, before pi's config, a window or any session: in-app (read-only: no
    // pi config) or This Mac's Phosphor service (migrating to it first when it is time).
    const mode = await decideLocalRuntime()
    // Quitting: a second launch never opens a window.
    if (mode === 'quit') return
    if (mode === 'in-app' && !inAppReadOnly()) preparePiConfig()
    startServices({ createWindow, mode })
    runtimeDecided()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  // A main-process throw with no listener prints to a terminal that a packaged
  // app does not have. Record it, then leave the default behaviour alone.
  process.on('uncaughtException', (error) => {
    log('main', 'uncaughtException', { message: error.message, stack: error.stack })
  })
  process.on('unhandledRejection', (reason) => {
    log('main', 'unhandledRejection', { reason: String(reason) })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !routinesKeepRunning()) app.quit()
})

configureShutdownApproval({
  needsConfirmation: () =>
    serviceLanesRunning() ||
    ptyManager.size > 0 ||
    hasPendingRoutineWork() ||
    registry.list().some(({ sessionId }) => {
      const client = registry.get(sessionId)?.client
      return client?.alive && client.activity.busy
    }),
  confirm: async (intent) => {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      message: intent === 'quit' ? 'Quit Phosphor?' : 'Restart to install the update?',
      detail:
        'There is active or unconfirmed work. Continuing stops all agents, routines, and terminals. Unfinished turns and terminal commands may be lost. Keep working to finish or save your work first.',
      buttons: ['Keep working', intent === 'quit' ? 'Stop work and quit' : 'Stop work and restart'],
      // Daemon mode: service lanes keep running; only Desktop's own work stops.
      ...serviceQuitOptions(intent),
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    return response === 1
  },
})

let quitting = false
let quitComplete = false
app.on('before-quit', (event) => {
  if (quitComplete) return
  event.preventDefault()
  if (quitting) return
  if (shutdownApproval.canQuit) {
    beginQuit()
    return
  }
  void shutdownApproval
    .request('quit')
    .then((approved) => {
      if (approved) beginQuit()
    })
    .catch((error: unknown) => log('main', 'quit confirmation failed', { error: String(error) }))
})

function beginQuit(): void {
  if (quitting) return
  shutdownApproval.beginTeardown()
  quitting = true
  void quitLaunchGate()
    .then(stopServices)
    .finally(() => {
      quitComplete = true
      app.quit()
    })
}

/**
 * Teardown for shutdowns Electron does not route through `before-quit`.
 *
 * Synchronous only: by the time these fire the parent is already going away,
 * so an awaited dispose would lose the race. Pi owns its session files, but
 * SIGTERM does not guarantee persistence of an unfinished turn. Nothing here
 * writes a recovery record; watchers and timers die with the process.
 */
function hardShutdown(): never {
  quitting = true
  try {
    ptyManager.killAll()
    registry.killAllSync()
    // Its kills are synchronous on POSIX; only the settlement is not awaited.
    void disposePackageJobs()
    void disposeMcpConnections(true)
  } catch {
    // best effort — we are exiting regardless
  }
  process.exit(0)
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    if (quitting) return
    hardShutdown()
  })
}

/**
 * Dev-only orphan guard: exit when the launcher goes away.
 *
 * `electron-vite dev` kills its Electron child only on rebuild — it installs
 * no exit handler of its own — and the child is not in the terminal's
 * foreground process group, so Ctrl-C kills the CLI and leaves the app
 * running. The dev command appears to hang (prompt returns, app still up,
 * further Ctrl-C does nothing) and the next `npm run dev` fights the orphan
 * for port 5173.
 *
 * Polling `kill(ppid, 0)` is the portable way to notice: no signal is sent,
 * it just throws once that pid is gone. Cheap at 1s, unref'd so it can never
 * itself hold the loop open, and dev-only so packaged builds (where the
 * parent legitimately exits first) are untouched.
 */
if (isDev && !app.isPackaged) {
  const launcherPid = process.ppid
  const orphanCheck = setInterval(() => {
    try {
      process.kill(launcherPid, 0)
    } catch {
      if (!quitting) hardShutdown()
    }
  }, 1000)
  orphanCheck.unref()
}
