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

  it('ends a lane open only on that lane, on its route, with its text', async () => {
    window.bench!.armOpen('Scripted reply', 'Second lane')
    document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    document.body.append('Scripted reply')
    await frames()
    history.pushState(null, '', '/lanes/host/lane/chat')
    const header = document.body.appendChild(document.createElement('button'))
    header.setAttribute('aria-label', 'Lane menu, Seeded lane')
    await frames()
    expect(window.bench!.opens).toEqual([])
    header.setAttribute('aria-label', 'Lane menu, Second lane')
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
