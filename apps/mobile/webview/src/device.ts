import { bytesToBase64 } from '@phosphor/shared/base64'
import type { DevicePort } from '@phosphor/shared/ipc'
import type { DeviceEffect } from '@phosphor/shared/mobile-bridge'
import type { Call } from './calls'

const encoder = new TextEncoder()

/**
 * The realm's `window.phosphor.device` (contract §0.2): each effect crosses as one
 * `device.effect` the broker answers. Saves resolve once the native share sheet took the file;
 * a haptic is fire and forget (the broker rate-limits it).
 */
export function createDevicePort(add: (call: Call) => void): DevicePort {
  const run = (effect: DeviceEffect) =>
    new Promise<void>((resolve, reject) =>
      add({ channel: `device:${effect.kind}`, args: [], effect, resolve: () => resolve(), reject }),
    )
  return {
    save: ({ name, mime, data }) =>
      run({
        kind: 'save',
        name,
        mime,
        bytes: bytesToBase64(typeof data === 'string' ? encoder.encode(data) : data),
      }),
    haptic(style) {
      run({ kind: 'haptic', style }).catch(() => undefined)
    },
  }
}
