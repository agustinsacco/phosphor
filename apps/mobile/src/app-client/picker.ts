import { bytesToBase64 } from '@phosphor/shared/base64'
import { File, FileMode } from 'expo-file-system'
import { Platform } from 'react-native'
import {
  ATTACHMENT_LIMITS as limit,
  parseAttachmentOp,
} from '@phosphor/shared/host-protocol-attachments'
import type { Attachment } from '../ui/model'
import { MobileActionError } from '../ui/model'
export const pickerAvailable = Platform.OS === 'android' || Platform.OS === 'ios'
/** The draft owns an opaque object. Native file references die with the draft/session. */
export function attachmentPicker(uuid: () => string, active: () => boolean) {
  const files = new WeakMap<Attachment, File>()
  function meta(file: File) {
    const size = file.size
    if (
      !file.exists ||
      !parseAttachmentOp({ type: 'attachments.begin', name: file.name, mime: file.type, size })
    )
      throw new MobileActionError('File unavailable or over the attachment size limit.')
    return size
  }
  return {
    async pick() {
      if (!active()) throw new MobileActionError('Session changed.')
      const result = await File.pickFileAsync({ multipleFiles: false })
      if (result.canceled) return null
      if (!active()) throw new MobileActionError('Session changed.')
      const file = result.result
      meta(file)
      const handle = { id: uuid(), name: file.name }
      files.set(handle, file)
      return handle
    },
    async read(handles: readonly Attachment[], check: () => void) {
      check()
      if (handles.length > limit.files) throw new MobileActionError('Too many attachments.')
      let total = 0
      const selected = handles.map((h) => {
        const file = files.get(h)
        if (!file) throw new MobileActionError('Pick this attachment again.')
        const size = meta(file)
        total += size
        return { file, size }
      })
      if (total > limit.hourlyBytes)
        throw new MobileActionError('Attachments exceed the upload limit.')
      const result = []
      for (const { file, size } of selected) {
        check()
        const handle = file.open(FileMode.ReadOnly)
        try {
          if (handle.size !== size) throw new MobileActionError('File changed. Pick it again.')
          const bytes = size ? await handle.readBytes(size) : new Uint8Array()
          check()
          if (bytes.length !== size || handle.size !== size)
            throw new MobileActionError('File changed. Pick it again.')
          result.push({ name: file.name, mime: file.type, data: bytesToBase64(bytes) })
        } finally {
          handle.close()
        }
        check()
      }
      return result
    },
  }
}
export type Picker = ReturnType<typeof attachmentPicker>
