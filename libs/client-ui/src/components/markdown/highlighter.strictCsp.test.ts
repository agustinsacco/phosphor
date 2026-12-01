import { afterEach, expect, it, vi } from 'vitest'

// A CSP without 'wasm-unsafe-eval' (the PWA production policy, the Expo realm) refuses to
// compile WebAssembly, so Shiki's Oniguruma engine can't load. Code still highlights.
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('highlights through the JavaScript regex engine when WebAssembly is refused', async () => {
  const { CompileError } = WebAssembly
  const refused = () => Promise.reject(new CompileError('Refused by CSP'))
  vi.stubGlobal('WebAssembly', {
    CompileError,
    compile: refused,
    compileStreaming: refused,
    instantiate: refused,
    instantiateStreaming: refused,
    Module: function Refused() {
      throw new CompileError('Refused by CSP')
    },
  })
  vi.resetModules()
  const { highlightCode } = await import('./highlighter')
  const html = await highlightCode('const a: number = 1 // one', 'ts')
  expect(html).toContain('<span style="--shiki-light:#AB5959;--shiki-dark:#CB7676">const </span>')
  expect(html).toContain(
    '<span style="--shiki-light:#A0ADA0;--shiki-dark:#758575DD"> // one</span>',
  )
})
