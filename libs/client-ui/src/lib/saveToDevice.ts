import { downloadBytes } from '@phosphor/shared/download'
import type { SaveDialogOptions } from '@shared/models'

export interface DeviceFile {
  /** The suggested file name, for the save dialog and the download alike. */
  name: string
  title: string
  filters?: SaveDialogOptions['filters']
  /** Read after the save dialog, so a cancelled dialog costs nothing. */
  content: () => string | Promise<string>
}

/**
 * Keep a file on this device: with `nativeFiles`, the save dialog, a write and
 * a reveal; otherwise the client's device port when it has one (the phone's share
 * sheet), else a download. Failures reach the caller.
 */
export async function saveToDevice(file: DeviceFile, nativeFiles: boolean): Promise<void> {
  if (!nativeFiles) {
    const device = window.phosphor.device
    const data = await file.content()
    if (device) return device.save({ name: file.name, mime: 'application/octet-stream', data })
    return downloadBytes(file.name, data)
  }
  const path = await window.phosphor.invoke('app:saveDialog', {
    title: file.title,
    defaultPath: file.name,
    ...(file.filters ? { filters: file.filters } : {}),
  })
  if (!path) return
  await window.phosphor.invoke('fs:writeFile', path, await file.content())
  await window.phosphor.invoke('app:revealPath', path)
}

/**
 * A save action's one name, for its label, tooltip and aria-label: `Save <what>`, ending with
 * ` to <to>…` when a place is given; a browser has no save dialog, so `Download <what>`.
 */
export const saveActionLabel = (what: string, nativeFiles: boolean, to?: string): string =>
  !nativeFiles ? `Download ${what}` : to ? `Save ${what} to ${to}…` : `Save ${what}`
