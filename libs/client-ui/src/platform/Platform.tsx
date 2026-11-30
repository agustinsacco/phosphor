import { createContext, useContext } from 'react'

/** UI capabilities only. Host authorization remains in the adapter and Host. */
export interface Platform {
  formFactor: 'expanded' | 'compact'
  /** Pane arrangement is independent of viewport size and native access. */
  splitPanes: boolean
  localLanes: boolean
  fileEditing: boolean
  terminal: boolean
  scriptedArtifacts: boolean
  /**
   * Model-authored HTML and SVG render as a preview (scripted where `scriptedArtifacts`,
   * static otherwise). Without it they show as inert source: no Blob, frame or staging.
   */
  htmlPreview: boolean
  /** Image clipboard access is native rather than a permission-gated browser API. */
  nativeImageClipboard: boolean
  /**
   * Files save, open and reveal through this device's file system: save dialogs, Downloads and
   * default apps, and Host files stream into viewers. A browser downloads and holds them instead.
   */
  nativeFiles: boolean
  /**
   * This client can keep a file on this device: a save dialog, a download or a share sheet.
   * Without it no save, export or download is offered (the phone app has no share module yet).
   */
  saveFiles: boolean
  machineSettings: boolean
  /** Spellcheck, autocomplete and prompt learning in text fields (Settings → Writing). */
  writingAssist: boolean
  /** The app-wide keyboard shortcuts Settings → Keybindings lists are installed. */
  appShortcuts: boolean
  /** UI scale is applied as native page zoom. */
  pageZoom: boolean
  /** Font preferences persist across restarts, not only for the page's life. */
  savedFontPrefs: boolean
  /** About can read the app, pi and runtime versions and run native update checks. */
  appInfo: boolean
  /** Send feedback files an issue through the native feedback service. */
  feedback: boolean
  /** The client can be installed as an app from this page (Settings → App installation). */
  installableApp: boolean
  /** A sign-in waiting on the system browser can be cancelled from here. */
  cancelSignIn: boolean
  /** Dictation runs on this device with a local speech model (Settings → Voice). */
  localVoice: boolean
  /** This browser/device owns its native notification permission. Desktop uses OS settings. */
  notificationPermission: boolean
  /** Local Brain UI is available for this launch. */
  localBrain: boolean
  /** This Mac’s Brain remains in Desktop even if the service owns its lanes. */
  desktopBrainOwner: boolean
  /** Machines → Debug log: main keeps this client's control and Host traffic (`hosts:traffic`). */
  hostTrafficLog: boolean
  /** This device keeps prefs of its own, so drafts This Mac's move recovered can be restored. */
  recoveredDrafts: boolean
  /** Settings → This device: the app's own push, Live Activity and test notification (Expo). */
  deviceSettings: boolean
}
export const DESKTOP_PLATFORM: Platform = Object.freeze({
  formFactor: 'expanded',
  splitPanes: true,
  localLanes: true,
  fileEditing: true,
  terminal: true,
  scriptedArtifacts: true,
  htmlPreview: true,
  nativeImageClipboard: true,
  nativeFiles: true,
  saveFiles: true,
  machineSettings: true,
  writingAssist: true,
  appShortcuts: true,
  pageZoom: true,
  savedFontPrefs: true,
  appInfo: true,
  feedback: true,
  installableApp: false,
  cancelSignIn: true,
  localVoice: true,
  localBrain: false,
  desktopBrainOwner: false,
  hostTrafficLog: true,
  recoveredDrafts: true,
  notificationPermission: false,
  deviceSettings: false,
})
/** Keep the UI available for this launch so turning Brain off doesn't remove its controls. */
export function desktopPlatform(
  brainEnabledAtLaunch: boolean,
  brainPreview: boolean,
  desktopBrainOwner = brainEnabledAtLaunch || brainPreview,
): Platform {
  return {
    ...DESKTOP_PLATFORM,
    localBrain: brainEnabledAtLaunch || brainPreview,
    desktopBrainOwner,
  }
}

export const COMPACT_PLATFORM: Platform = Object.freeze({
  formFactor: 'compact',
  splitPanes: false,
  localLanes: false,
  fileEditing: false,
  // Host shells over the Host connection; a browser never opens a local one.
  terminal: true,
  scriptedArtifacts: false,
  htmlPreview: true,
  nativeImageClipboard: false,
  nativeFiles: false,
  saveFiles: true,
  // Host settings over the Host connection, after the explicit configuration access request.
  machineSettings: true,
  writingAssist: false,
  appShortcuts: false,
  pageZoom: false,
  savedFontPrefs: false,
  appInfo: false,
  feedback: false,
  installableApp: true,
  cancelSignIn: false,
  localVoice: false,
  localBrain: false,
  desktopBrainOwner: false,
  hostTrafficLog: false,
  recoveredDrafts: false,
  notificationPermission: true,
  deviceSettings: false,
})
/** A wide browser changes presentation, never its authority or native capabilities. */
export const WIDE_BROWSER_PLATFORM: Platform = Object.freeze({
  ...COMPACT_PLATFORM,
  formFactor: 'expanded',
})
/**
 * The phone app (Expo) hosts the compact shell. Its native side owns installation,
 * notification permission and sign-in's system browser, so the page can cancel a
 * sign-in but never install itself or ask for permission. Terminal, Host configuration
 * and HTML previews are not admitted to its page. Saves use the native share sheet.
 * Machine management (enroll, rename, reach, remove) stays:
 * it needs only Control, not `machineSettings`.
 */
export const EXPO_PLATFORM: Platform = Object.freeze({
  ...COMPACT_PLATFORM,
  terminal: false,
  machineSettings: false,
  htmlPreview: false,
  installableApp: false,
  cancelSignIn: true,
  notificationPermission: false,
  deviceSettings: true,
})
/** The phone app on a wide screen (a tablet or a landscape foldable). */
export const EXPO_WIDE_PLATFORM: Platform = Object.freeze({
  ...EXPO_PLATFORM,
  formFactor: 'expanded',
})
const PlatformContext = createContext(DESKTOP_PLATFORM)
export const PlatformProvider = PlatformContext.Provider
export const usePlatform = (): Platform => useContext(PlatformContext)

/** For layout variations only, not a capability or a device check. */
export const useCompactPresentation = (): boolean => usePlatform().formFactor === 'compact'
