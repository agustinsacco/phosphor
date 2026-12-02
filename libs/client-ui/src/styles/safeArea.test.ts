import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// The system insets are counted once. A browser reports them through env(); the phone app's
// Android view already pads the WebView by them, so its realm sets the --px-safe-* tokens to
// 0px (apps/mobile/webview/src/insets.ts). A rule that reads env() itself would add them again.
const src = join(import.meta.dirname, '..')
const TOKENS = 'styles/safe-area.css'
const sources = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
  (file) => /\.(css|tsx?)$/.test(file) && !/\.test\.tsx?$/.test(file),
)

it('reads the safe-area insets only through the --px-safe-* tokens', () => {
  const direct = sources.filter(
    (file) => file !== TOKENS && readFileSync(join(src, file), 'utf8').includes('safe-area-inset'),
  )
  expect(direct).toEqual([])
})

it('defines each token from its env() inset, zero where there is none', () => {
  const css = readFileSync(join(src, TOKENS), 'utf8')
  for (const side of ['top', 'right', 'bottom', 'left'])
    expect(css).toContain(`--px-safe-${side}: env(safe-area-inset-${side}, 0px);`)
  expect(readFileSync(join(src, 'styles/index.css'), 'utf8')).toContain(
    "@import './safe-area.css';",
  )
})
