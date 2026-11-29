import { readBrowserImage, writeBrowserImage } from '@phosphor/shared/browser-image-clipboard'
import { downloadBytes } from '@phosphor/shared/download'
import type { DeviceEffects } from '@phosphor/remote-api/ports'
import { staticArtifactPreview } from './preview'

export const browserEffects = {
  readImage: readBrowserImage,
  writeImage: writeBrowserImage,
  save: downloadBytes,
  preview: {
    create: (bytes, type) => URL.createObjectURL(new Blob([bytes], { type })),
    revoke: (url) => URL.revokeObjectURL(url),
  },
  stageHtml: staticArtifactPreview,
  openExternal(url) {
    // noopener intentionally withholds a handle even when navigation succeeds.
    window.open(url, '_blank', 'noopener,noreferrer')
  },
} satisfies DeviceEffects
