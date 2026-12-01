import { expect, it } from 'vitest'
import { highlightCode } from './highlighter'

// Characterization: Desktop's highlighter (Shiki's default Oniguruma WASM engine) and its
// exact output. Pinned before the strict-CSP fallback; it must not change.
it('highlights with the dual-theme CSS variables, exactly as Desktop renders it', async () => {
  const html = await highlightCode('const a: number = 1 // one', 'ts')
  expect(html).toMatchInlineSnapshot(
    `"<pre class="shiki shiki-themes vitesse-light vitesse-dark" style="--shiki-light:#393a34;--shiki-dark:#dbd7caee;--shiki-light-bg:#ffffff;--shiki-dark-bg:#121212" tabindex="0"><code><span class="line"><span style="--shiki-light:#AB5959;--shiki-dark:#CB7676">const </span><span style="--shiki-light:#B07D48;--shiki-dark:#BD976A">a</span><span style="--shiki-light:#999999;--shiki-dark:#666666">: </span><span style="--shiki-light:#2E8F82;--shiki-dark:#5DA994">number</span><span style="--shiki-light:#999999;--shiki-dark:#666666"> =</span><span style="--shiki-light:#2F798A;--shiki-dark:#4C9A91"> 1</span><span style="--shiki-light:#A0ADA0;--shiki-dark:#758575DD"> // one</span></span></code></pre>"`,
  )
})

it('an unknown language renders escaped plain text in the same frame', async () => {
  expect(await highlightCode('<b>x</b>', 'no-such-language')).toMatchInlineSnapshot(
    `"<pre class="shiki shiki-themes vitesse-light vitesse-dark" style="--shiki-light:#393a34;--shiki-dark:#dbd7caee;--shiki-light-bg:#ffffff;--shiki-dark-bg:#121212" tabindex="0"><code><span class="line"><span>&#x3C;b>x&#x3C;/b></span></span></code></pre>"`,
  )
})
