import type { IpcInvokeMap, PhosphorApi } from '@phosphor/shared/ipc'
import type { NativeNotice } from '@phosphor/shared/notifications'

export type { HashPort, IdentityCrypto } from '@phosphor/host-client/crypto'

export interface NotifySink {
  notify(notice: NativeNotice): Promise<boolean>
  /** Handle delivery failures; check current again after any asynchronous step. */
  attention(notice: NativeNotice, current: () => boolean): Promise<void>
}

export interface DeviceEffects {
  /** Keep a file on this device. Absent: this client can't, and refuses before reading bytes. */
  save?(name: string, bytes: Uint8Array<ArrayBuffer>): void | Promise<void>
  preview?: {
    /** The largest preview `create` takes, when below the browser's; reads stop at it. */
    maxBytes?: number
    create(bytes: Uint8Array<ArrayBuffer>, mime: string): string
    revoke(url: string): void
  }
  stageHtml?: (...args: IpcInvokeMap['artifacts:stageHtml']['args']) => string
  readImage?: () => Promise<IpcInvokeMap['clipboard:readImage']['result']>
  writeImage?: (...args: IpcInvokeMap['clipboard:writeImage']['args']) => Promise<void>
  openExternal(url: string): void | Promise<void>
}

/** Absent in the PWA: the existing Host paths send directly. A review port replaces them. */
export interface ApprovalPort {
  ops(...args: IpcInvokeMap['ops:run']['args']): Promise<IpcInvokeMap['ops:run']['result']>
  /** Review every reply shape; a selection (not just a boolean) can approve a dialog. */
  dialog(...args: IpcInvokeMap['pi:extensionUiResponse']['args']): Promise<void>
  brain?: NonNullable<PhosphorApi['hostBrain']>['answer']
}

export function effectUnavailable(): never {
  throw new Error('This device does not support that effect.')
}
