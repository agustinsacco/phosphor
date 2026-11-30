# PWA vs Expo realm latency benchmark

Measures the owner rule "phone latency no worse than the PWA on the same device": the
PWA in Chrome against the Expo app's WebView realm, interleaved on one Android device.

```bash
E2E_EMULATOR_PORT=5588 bash tools/mobile-e2e/device.sh start
# Serve a target on the Mac and reverse its port to the device, then:
node tools/mobile-e2e/bench/run.ts --serial emulator-5588 \
  --pwa chrome:http://localhost:4179/lanes --realm webview:works.phosphor.mobile.bench
E2E_EMULATOR_PORT=5588 bash tools/mobile-e2e/device.sh stop
```

A target is `chrome:<url>` (fresh Chrome via Playwright's `_android`) or
`webview:<package>` (the app's WebView over its DevTools socket). The run prints JSON:
engine versions, per-trial values and one verdict per metric and condition. It exits 1 if
any verdict fails. It refuses to run when Chrome's and Android System WebView's major
versions differ, and it only drives the `--serial` device.

## Metrics

All timing happens on the device (`instrument.ts`); there is no product code change.

- **Event-to-paint p95 while streaming.** Stamped deltas `⟦n@t⟧` at 50 per second; the
  first frame after a marker enters the DOM, minus `t`. The first 100 are discarded.
- **Keypress-to-paint**, idle and during the stream: `adb shell input keyevent` every
  100 ms; capture-phase `keydown` `timeStamp` to the frame after its `input` event, so a
  key that changed nothing is never timed.
- **Lane open**: lane row `pointerup` to the first frame on that lane's route whose
  header names it (`Lane menu, <name>`) and whose transcript shows `--ready-text`. Opens
  alternate between the `--lanes` (two or more). The first open after load and the
  re-opens are reported separately.

A trial fails unless every expected sample arrives within 30 s: every marker painted,
every key changed the composer, every open completed. A slow tail is never dropped.

## Pass rule

Seven trials per target, interleaved, each on a fresh process. Per trial: p95 for events
and keys, the median for lane opens. `Δ = median(realm) − median(PWA)`; PASS iff
`Δ ≤ max(floor, IQR of the PWA's trials)`, with a 2 ms floor (10 ms for lane opens).
There is no one-frame margin: one dropped frame is a regression. `stats.ts` holds the
rule and `stats.test.ts` pins it.

## What runs today

- The stream source is the realm test page's in-page fake broker
  (`apps/mobile/webview/e2e`, `window.fakeBroker.stream`). Serve it with
  `vite preview --config apps/mobile/webview/e2e/vite.config.mts --port 4179` and
  `adb reverse tcp:4179 tcp:4179`.
- The dry run names the same Chrome target twice (PWA against PWA) and must pass. It
  qualifies the harness, not the realm: it is not PWA-versus-Expo evidence.
- A target without a stamped stream source (the real PWA, the bench APK) fails with
  that reason until the fixture below exists.

Not built yet: the shared fixture both real targets need (real Control routes, the Host
CLI with `fake-pi` stamping its stream under `FAKE_PI_STREAM_STAMP=1`, a fake GoTrue PKCE
endpoint for native sign-in), and the `stage.py --bench` package
`works.phosphor.mobile.bench` (`shell: 'web'`, WebView debugging, loopback socket).
