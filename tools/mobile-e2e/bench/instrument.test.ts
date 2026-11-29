// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { installProbes } from './instrument'

const frames = async (count = 3) => {
  for (let n = 0; n < count; n++) await new Promise((resolve) => requestAnimationFrame(resolve))
}

beforeEach(() => {
  delete window.bench
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
  installProbes()
})

describe('bench probes', () => {
  it('times a key only when it changed the composer', async () => {
    const composer = document.body.appendChild(document.createElement('textarea'))
    composer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }))
    await frames()
    expect(window.bench!.keys).toEqual([])
    composer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }))
    composer.value = 'a'
    composer.dispatchEvent(new Event('input', { bubbles: true }))
    await frames()
    expect(window.bench!.keys).toHaveLength(1)
  })

  it("ends a lane open only on a lane route that shows that lane's own text", async () => {
    window.bench!.armOpen('Say goodbye')
    document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    document.body.append('Say goodbye')
    await frames()
    expect(window.bench!.opens).toEqual([])
    history.pushState(null, '', '/lanes/host/lane/chat')
    await frames()
    expect(window.bench!.opens).toHaveLength(1)
  })

  it('counts each stamped marker once, at the frame after it appears', async () => {
    const line = document.body.appendChild(document.createElement('p'))
    line.textContent = `⟦0@${Date.now()}⟧ `
    await frames()
    line.textContent += `⟦1@${Date.now()}⟧ `
    await frames()
    expect(window.bench!.events).toHaveLength(2)
  })
})
