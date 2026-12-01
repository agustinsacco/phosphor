#!/usr/bin/env node
/**
 * Regenerate the platform icon assets from apps/desktop/build/icon.svg.
 *
 *   node tools/scripts/generate-icons.mjs
 *
 * Renders the SVG with Playwright's bundled Chromium (already a
 * devDependency) so the rasterization matches what the renderer would
 * paint — no extra image tooling as a dependency. Produces:
 *
 *   apps/desktop/build/icon.png     1024×1024 (linux; install.sh downloads this)
 *   apps/desktop/build/icons/*.png  per-size linux set (electron-builder picks the best)
 *   apps/desktop/build/icon.icns    macOS (via `iconutil`, so darwin-only)
 *   apps/site/public/favicon.svg  a copy of icon.svg
 *   apps/web/public/icons/*.png    regular, Android maskable and Apple touch icons
 *   apps/mobile/assets/*.png       app icon, Android adaptive foreground and themed monochrome
 *
 * Pass --web-only to regenerate only the PWA and phone assets, on any platform.
 *
 * The favicon is written here rather than kept by hand because it WAS kept by
 * hand: it sat byte-identical to a superseded icon.svg with nothing comparing
 * the two, so a mark revision would regenerate eight platform binaries and
 * silently leave the browser tab on the old logo.
 *
 * macOS art is inset inside its canvas (MACOS_TILE_RATIO). icon.svg is a
 * full-bleed rounded tile, and macOS does NOT inset for you — shipping it
 * edge-to-edge made Phosphor render visibly larger than every neighbouring dock
 * icon. Apple's grid puts a rounded-rect app tile at ~80% of the canvas.
 *
 * Maintainer script — not part of the build; run it when the mark changes
 * and commit the regenerated binaries.
 */
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const buildDir = join(root, 'apps/desktop/build')
const tmp = join(buildDir, '.icon-tmp')
const svg = readFileSync(join(buildDir, 'icon.svg'), 'utf8')
const webOnly = process.argv.includes('--web-only')

const SIZES = [16, 32, 48, 64, 128, 256, 512, 1024]

/**
 * Fraction of the canvas the tile occupies on macOS. Apple's icon grid sizes
 * a rounded-rect app tile at 824/1024 of the full canvas, the remainder being
 * transparent margin that the system relies on for optical alignment.
 */
const MACOS_TILE_RATIO = 824 / 1024

/**
 * Scale of the svg inside an Android adaptive foreground. The launcher shows the central
 * 72/108 and masks to a 66/108 safe circle; the mark (orbit head included) spans ~74% of
 * the svg, so 0.72 keeps it at ~53% of the layer, inside that circle with the margin
 * neighbouring launcher icons have.
 */
const ADAPTIVE_MARK_RATIO = 0.72

/** Render the same mark; installation icons let the OS round the opaque tile. */
async function render(browser, size, inset, fullBleed = false, tile = true, bloom = true) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  })
  const art = Math.round(size * inset)
  const pad = (size - art) / 2
  await page.setContent(
    `<!doctype html><style>html,body{margin:0;background:transparent}` +
      `svg{display:block;width:${art}px;height:${art}px;` +
      `position:absolute;left:${pad}px;top:${pad}px}</style>${svg}`,
  )
  if (fullBleed) {
    // Keep the canonical beacon geometry and colour. Only remove the tile's
    // corner cutouts: Android and iOS apply their own launcher masks.
    await page.locator('svg > rect').evaluate((tile) => tile.removeAttribute('rx'))
  }
  // An adaptive foreground is the mark alone; the launcher paints the tile colour behind it.
  if (!tile) await page.locator('svg > rect').evaluate((rect) => rect.remove())
  // A themed icon is a tinted silhouette: the bloom would tint into a flat disc behind it.
  if (!bloom) await page.locator('svg > circle[fill="url(#bloom)"]').evaluate((c) => c.remove())
  // Regular icons retain transparent rounded corners.
  const png = await page.screenshot({ omitBackground: true })
  await page.close()
  return png
}

/** macOS iconset naming: logical size → [filename, pixel size]. */
const ICONSET = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024],
]

if (!webOnly) {
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
}

const browser = await chromium.launch()
try {
  const webIcons = join(root, 'apps/web/public/icons')
  mkdirSync(webIcons, { recursive: true })
  for (const size of [192, 512]) {
    writeFileSync(join(webIcons, `icon-${size}.png`), await render(browser, size, 1))
    // The existing mark fits inside the central 80%-diameter safe circle.
    writeFileSync(join(webIcons, `maskable-${size}.png`), await render(browser, size, 1, true))
  }
  writeFileSync(join(webIcons, 'apple-touch-icon.png'), await render(browser, 180, 1, true))
  console.log('✓ apps/web/public/icons/ (regular, maskable, Apple touch)')
  // Phone: iOS masks the full-bleed tile itself; Android composes the transparent mark over
  // app.json's adaptiveIcon.backgroundColor (the tile colour) and tints it when themed.
  const mobileAssets = join(root, 'apps/mobile/assets')
  mkdirSync(mobileAssets, { recursive: true })
  writeFileSync(join(mobileAssets, 'icon.png'), await render(browser, 1024, 1, true))
  const adaptive = (bloom) => render(browser, 1024, ADAPTIVE_MARK_RATIO, false, false, bloom)
  writeFileSync(join(mobileAssets, 'adaptive-icon.png'), await adaptive(true))
  writeFileSync(join(mobileAssets, 'adaptive-icon-monochrome.png'), await adaptive(false))
  console.log('✓ apps/mobile/assets/ (icon, adaptive foreground, monochrome)')
  if (!webOnly) {
    for (const size of SIZES) {
      // Full-size for linux, inset for the macOS iconset.
      writeFileSync(join(tmp, `icon-${size}.png`), await render(browser, size, 1))
      writeFileSync(join(tmp, `mac-${size}.png`), await render(browser, size, MACOS_TILE_RATIO))
    }
  }
} finally {
  await browser.close()
}
if (webOnly) process.exit(0)

// linux / install.sh
copyFileSync(join(tmp, 'icon-1024.png'), join(buildDir, 'icon.png'))
console.log('✓ build/icon.png (1024)')

// linux icon set — electron-builder picks the closest size per context
// instead of downscaling the single 1024 for a 22px tray slot.
const iconsDir = join(buildDir, 'icons')
rmSync(iconsDir, { recursive: true, force: true })
mkdirSync(iconsDir, { recursive: true })
for (const size of SIZES.filter((s) => s >= 16 && s <= 512)) {
  copyFileSync(join(tmp, `icon-${size}.png`), join(iconsDir, `${size}x${size}.png`))
}
console.log('✓ build/icons/ (16-512)')

// Dev dock icon: main.ts feeds this to app.dock.setIcon in unpackaged runs.
// It needs the same inset as the .icns, or the dev dock icon renders visibly
// larger than its neighbours (the packaged app gets it from icon.icns).
copyFileSync(join(tmp, 'mac-1024.png'), join(buildDir, 'icon-dock.png'))
console.log('✓ build/icon-dock.png (inset, dev dock)')

// macOS
if (process.platform === 'darwin') {
  const iconset = join(tmp, 'icon.iconset')
  mkdirSync(iconset)
  for (const [name, px] of ICONSET) {
    copyFileSync(join(tmp, `mac-${px}.png`), join(iconset, name))
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(buildDir, 'icon.icns')])
  console.log('✓ build/icon.icns')
} else {
  console.log('– skipped icon.icns (iconutil is darwin-only)')
}

// site — the browser tab. A plain copy, so `git status` after a mark change
// shows the site asset alongside the binaries instead of hiding the drift.
copyFileSync(join(buildDir, 'icon.svg'), join(root, 'apps/site', 'public', 'favicon.svg'))
console.log('✓ apps/site/public/favicon.svg')

rmSync(tmp, { recursive: true, force: true })
