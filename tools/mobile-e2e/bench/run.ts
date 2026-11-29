/**
 * PWA (Chrome) vs Expo realm (Android System WebView) on one owned Android device; README.md.
 *   npx tsx tools/mobile-e2e/bench/run.ts --serial emulator-5588 \
 *     --pwa chrome:http://localhost:4179/ --realm webview:works.phosphor.mobile.bench
 * A target is `chrome:<url>` or `webview:<package>`. Naming the same target twice is the dry run.
 */
import { _android, type AndroidDevice, type Page } from 'playwright'
import { parseArgs } from 'node:util'
import { installProbes, type BenchSamples } from './instrument.ts'
import { compare, trialValue, type Metric, type Verdict } from './stats.ts'

const { values: args } = parseArgs({
  options: {
    serial: { type: 'string' },
    pwa: { type: 'string' },
    realm: { type: 'string' },
    trials: { type: 'string', default: '7' },
    'stream-seconds': { type: 'string', default: '60' },
    opens: { type: 'string', default: '20' },
    keys: { type: 'string', default: '200' },
    lane: { type: 'string', default: 'Seeded lane' },
    'ready-text': { type: 'string', default: 'Scripted reply' },
  },
})
const CHROME = 'com.android.chrome'
const STREAM_INTERVAL_MS = 20 // 50 deltas/s, as fake-pi streams
const WARMUP = 100

type Target = { kind: 'chrome'; url: string } | { kind: 'webview'; pkg: string }
function target(spec: string | undefined): Target {
  const [kind, value] = [spec?.slice(0, spec.indexOf(':')), spec?.slice(spec.indexOf(':') + 1)]
  if (kind === 'chrome' && value) return { kind, url: value }
  if (kind === 'webview' && value && /^[a-z][\w.]+$/.test(value)) return { kind, pkg: value }
  throw new Error(`A target is chrome:<url> or webview:<package>, not ${spec}`)
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Only the named device: never another emulator on the same adb server. */
async function ownedDevice(serial: string): Promise<AndroidDevice> {
  const devices = await _android.devices({ omitDriverInstall: true })
  const device = devices.find((d) => d.serial() === serial)
  for (const other of devices) if (other !== device) await other.close()
  if (!device) throw new Error(`${serial} is not attached`)
  return device
}

async function versions(device: AndroidDevice) {
  const version = async (pkg: string) =>
    /versionName=(\S+)/.exec((await device.shell(`dumpsys package ${pkg}`)).toString())?.[1]
  const chrome = await version(CHROME)
  const webview = await version('com.google.android.webview')
  if (chrome?.split('.')[0] !== webview?.split('.')[0])
    throw new Error(`Chrome ${chrome} and WebView ${webview} majors differ`)
  return { chrome, webview }
}

/** A fresh process for the target, probed before anything else runs where possible. */
async function open(
  device: AndroidDevice,
  t: Target,
): Promise<{ page: Page; close(): Promise<void> }> {
  if (t.kind === 'chrome') {
    await device.shell(`am force-stop ${CHROME}`)
    const context = await device.launchBrowser()
    await context.addInitScript(installProbes)
    const page = await context.newPage()
    await page.goto(t.url)
    // Android Chrome does not always run init scripts in the first tab; the probes are idempotent.
    await page.evaluate(installProbes)
    return { page, close: () => context.close() }
  }
  await device.shell(`am force-stop ${t.pkg}`)
  await device.shell(`monkey -p ${t.pkg} -c android.intent.category.LAUNCHER 1`)
  const page = await (await device.webView({ pkg: t.pkg })).page()
  await page.evaluate(installProbes)
  return { page, close: () => device.shell(`am force-stop ${t.pkg}`).then(() => {}) }
}

const read = (page: Page): Promise<BenchSamples> =>
  page.evaluate(() => {
    const { events, keys, opens } = window.bench!
    return { events: [...events], keys: [...keys], opens: [...opens] }
  })

/** First open after load, then re-opens: tap the row, wait for the lane, go back. */
async function laneOpens(page: Page, count: number) {
  const row = page.getByRole('button', { name: new RegExp(`^${args.lane}`) }).first()
  for (let n = 0; n < count; n++) {
    const before = (await read(page)).opens.length
    await page.evaluate((text) => window.bench!.armOpen(text), args['ready-text']!)
    await row.click()
    await page.waitForFunction((n) => window.bench!.opens.length > n, before)
    if (n < count - 1) await page.getByRole('button', { name: 'Back to lanes' }).click()
  }
  return (await read(page)).opens
}

/** Composer keys through adb, one every 100 ms; `stream` runs alongside when given. */
async function keys(device: AndroidDevice, page: Page, count: number) {
  await page.getByRole('textbox', { name: 'Chat message', exact: true }).click()
  const before = (await read(page)).keys.length
  for (let n = 0; n < count; n++) {
    await device.shell('input keyevent 29')
    await pause(100)
  }
  await page.getByRole('textbox', { name: 'Chat message', exact: true }).fill('')
  return (await read(page)).keys.slice(before)
}

async function trial(device: AndroidDevice, t: Target) {
  const session = await open(device, t)
  try {
    const { page } = session
    const opens = await laneOpens(page, Number(args.opens))
    const idleKeys = await keys(device, page, Number(args.keys))
    const deltas = (Number(args['stream-seconds']) * 1000) / STREAM_INTERVAL_MS
    // The in-page fake broker streams stamped deltas; a Host fixture does with FAKE_PI_STREAM_STAMP.
    const streaming = page.evaluate(
      ([count, ms]) =>
        (
          window as unknown as { fakeBroker: { stream(c: number, ms: number): Promise<void> } }
        ).fakeBroker.stream(count, ms),
      [deltas, STREAM_INTERVAL_MS] as const,
    )
    const busyKeys = await keys(device, page, Math.min(Number(args.keys), deltas / 5))
    await streaming
    const { events } = await read(page)
    return {
      'event-to-paint': trialValue('event-to-paint', events, WARMUP),
      'keypress-to-paint': trialValue('keypress-to-paint', idleKeys),
      'keypress-to-paint-streaming': trialValue('keypress-to-paint', busyKeys),
      'lane-open-first': opens[0]!,
      'lane-open': trialValue('lane-open', opens.slice(1)),
    }
  } finally {
    await session.close()
  }
}

type TrialResult = Awaited<ReturnType<typeof trial>>
const METRIC: Record<keyof TrialResult, Metric> = {
  'event-to-paint': 'event-to-paint',
  'keypress-to-paint': 'keypress-to-paint',
  'keypress-to-paint-streaming': 'keypress-to-paint',
  'lane-open-first': 'lane-open',
  'lane-open': 'lane-open',
}

async function main() {
  const pwa = target(args.pwa)
  const realm = target(args.realm)
  const device = await ownedDevice(args.serial ?? '')
  const results: Record<'pwa' | 'realm', TrialResult[]> = { pwa: [], realm: [] }
  try {
    const engines = await versions(device)
    // Chrome's first-run notification sheet would take the composer's keys.
    await device.shell(`pm grant ${CHROME} android.permission.POST_NOTIFICATIONS`)
    // Interleaved so drift and the Host/device clock offset cancel in the difference.
    for (let n = 0; n < Number(args.trials); n++)
      for (const [name, t] of [
        ['pwa', pwa],
        ['realm', realm],
      ] as const)
        results[name].push(await trial(device, t))
    const verdicts: (Verdict & { condition: string })[] = (
      Object.keys(METRIC) as (keyof TrialResult)[]
    ).map((condition) => ({
      condition,
      ...compare(
        METRIC[condition],
        results.pwa.map((r) => r[condition]),
        results.realm.map((r) => r[condition]),
      ),
    }))
    console.log(JSON.stringify({ engines, pwa, realm, results, verdicts }, null, 2))
    process.exitCode = verdicts.every((v) => v.pass) ? 0 : 1
  } finally {
    await device.close()
  }
}

await main()
