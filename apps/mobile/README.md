# Phosphor mobile (iOS and Android)

An Expo app for iPhone and Android phones. It is **not released**: there is no
store listing, production build profile, or submit configuration. The entry screen
uses local preview data: lane creation, chat drafts and diffs do not contact a
Host. The Host adapter has separate contract tests. It is not wired to sign-in
or the preview screens.

| Piece           | Version                                                              | Source                           |
| --------------- | -------------------------------------------------------------------- | -------------------------------- |
| Expo SDK        | 58 (`expo ~58.1.0`)                                                  | npm `latest` tag on 2026-11-28   |
| React Native    | 0.88.1 (New Architecture only)                                       | `expo/bundledNativeModules.json` |
| React           | 19.3.0                                                               | same                             |
| Router          | `expo-router ~58.0.33`                                               | same                             |
| Safe area / SVG | `react-native-safe-area-context ~5.11.1`, `react-native-svg 15.16.0` | same                             |
| Node            | `^22.13 \|\| ^24.3 \|\| >=26`                                        | `expo` `engines`                 |

`npm run check:deps` (`expo install --check`) is the version gate: it must say
`Dependencies are up to date`.

## Layout

```
app/_layout.tsx    root layout: status bar + a headerless Stack
app/index.tsx      `/`: renders the default export of src/ui/MobileApp
src/ui/            the UI (owned separately; MobileApp.tsx is its entry)
src/data/          data and Host access (owned separately)
test/              Jest suites for this foundation (tests cannot live in app/:
                   every file there is a route)
metro.boundary.js  what Metro may bundle from the repository (below)
```

Expo Router's own root (`ExpoRoot`) already mounts the one `SafeAreaProvider`, so
no layout or screen adds another; read insets with `useSafeAreaInsets()` or
`SafeAreaView`. `test/routes.test.tsx` fails if an upgrade drops it.

## Setup

The app has its own install and lockfile. The root `npm ci` and `postinstall` do
not touch it.

```bash
npm ci --prefix apps/mobile
npm run typecheck --prefix apps/mobile   # tsc for app + tests
npm test --prefix apps/mobile            # Jest (jest-expo)
npx vitest run apps/mobile/src           # from repo root: transport and model tests
npm run check:deps --prefix apps/mobile  # Expo SDK version check
npm run bundle --prefix apps/mobile      # Metro + Hermes bundles for iOS and Android, no native tools
```

`npm start` serves a **development build** (`expo-dev-client`), not Expo Go,
because the crypto and transport work above will add native modules Expo Go
does not have. Build one of two ways:

- **Locally.** iOS: macOS with Xcode and CocoaPods, then `npm run ios --prefix apps/mobile`
  (`--device` for a cable-connected iPhone, which also needs an Apple
  development team selected in Xcode). Android: Android Studio (SDK and
  platform-tools) and JDK 17, then `npm run android --prefix apps/mobile` with a
  USB-debugging phone or an emulator. Both generate `ios/` and `android/`, which
  are ignored: native projects come from `app.json` (Continuous Native Generation).
- **EAS (cloud).** `npx eas-cli login`, then `npx eas-cli init` once, which writes
  the project id into `app.json`. Profiles in `eas.json`:
  `development` (dev client, internal distribution, Android APK),
  `development-simulator` (iOS Simulator build), `preview` (no dev client,
  internal distribution). Internal iOS builds need an Apple Developer account and
  each iPhone registered with `npx eas-cli device:create`.

Then `npm start --prefix apps/mobile` and open the dev build; the phone must reach
the Metro port on your machine (same network, or `--tunnel`).

Identifiers: `works.phosphor.mobile` on both platforms, URL scheme `phosphor`.
There is no app icon yet; builds use Expo's default.

## Code boundaries

The mobile bundle may use repository code only from `@phosphor/shared` and
`@phosphor/host-client`. `metro.boundary.js` enforces this in Metro's
`resolveRequest`, so a violation fails `npm start` and `npm run bundle`:

- `@phosphor/shared/*` and `@phosphor/host-client/*` resolve through the
  package's `exports`. An unexported subpath is refused.
- Every other `@phosphor/*` package and the `@/` and `@shared/` aliases are refused.
- Node built-ins (`fs`, `node:crypto`, …) are refused from app and library source.
- Test-only files (`*.test.*`, `__fixtures__/`, `host-protocol-testing`) are refused.
- npm imports made by those libraries resolve from `apps/mobile/node_modules`, never
  from a `node_modules` above `libs/`. So `apps/mobile/package.json` declares the
  libraries' npm dependencies at the same ranges (`typebox`, `luxon`,
  `cron-parser`), and `tsconfig.json` `paths` points tsc at them.
  `test/shared-dependencies.test.ts` checks both.
- Metro watches only `libs/shared` and `libs/host-client`. Expo's `tsconfigPaths`
  is off, so Metro resolution has one owner: the boundary.

## Account, crypto and reconnect: what exists and what mobile needs

This section separates what the source says from what has been observed. **Nothing
here has run on a phone yet.**

**Sign-in.** Desktop's sign-in (`apps/desktop/electron/account/`) is GitHub
through Supabase PKCE with a one-shot loopback redirect (`loopback.ts`, RFC 8252
§7.3). The refresh token is stored encrypted by the OS keychain (`vault.ts`). It
uses `node:crypto`, `node:http` and Electron, so none of it runs in React Native. The
PWA's sign-in uses cookies plus CSRF on the app origin and cannot register clients.
Mobile would need: PKCE through a system auth session (for example
`expo-web-browser`) returning to a `phosphor://` or universal-link redirect; that
redirect added to Supabase's allowlist (a Control deployment change, not made); and
the refresh token in `expo-secure-store` (Keychain or Keystore). None of this is
implemented.

**Control.** A native caller sends a Supabase access token as Bearer
(`docs/control-plane.md`). `POST /api/v1/clients {label}` registers a client and
`POST /api/v1/grants {hostId, clientId}` returns a short-lived grant with the
Host's endpoint and public key. The parsers and routes are pure
(`@phosphor/shared/control-api`), so mobile can use them. Open question: client
registration is documented as registering “a Desktop install”. Whether a phone
needs its own client kind is for Control to decide.

**Host connection.** `createHostConnection` (`@phosphor/host-client/connection`)
takes `identity` (an `IdentityCrypto`) and `socket` as ports. The default
`browserCrypto` uses `globalThis.crypto.randomUUID`, `getRandomValues` and
`crypto.subtle` (Ed25519 verify, SHA-256). React Native and Hermes provide none of
these by default, so mobile must pass its own `IdentityCrypto` (randomness from
`expo-crypto`, plus a reviewed Ed25519 verifier). None is added yet.
`hostEndpoint` accepts only `https://*.ts.net`, so the phone must be on the
tailnet (the Tailscale app, with MagicDNS).

**WebSocket Origin: a blocker.** The Host admits a connection with no `Origin`
header, or with exactly the configured web-app origin
(`apps/host/src/api/browser-origin.ts`). React Native's WebSocket always sends an
`Origin` header:

- Android: if the caller passes no `origin` header, `WebSocketModule.kt` adds
  `origin: https://<host>[:port]`, built from the socket URL
  (`node_modules/react-native/ReactAndroid/.../websocket/WebSocketModule.kt`,
  `getDefaultOrigin`).
- iOS: `RCTWebSocketModule.mm` hands the request to SocketRocket, which sets
  `Origin` from the URL when none is given. This comes from upstream SocketRocket;
  that pod is not in `node_modules`.

So the Host should refuse a stock React Native socket. This is a source finding.
It still has to be observed on a device. The Host's checks stay unchanged.
Options to review:

1. A native WebSocket transport (an Expo module) that sends no `Origin`, matching
   how Desktop connects.
2. A Host protocol change that admits native mobile clients through an explicit,
   authenticated signal.

Not acceptable: sending the PWA's origin, or widening the Host's allowed origins.

**Reconnect.** `host-client` already retries with backoff and has `wake()`, which
retries now or pings a socket that may have slept (`retry.ts`, `WAKE_PROBE_MS`).
The PWA calls it on page lifecycle events. Mobile has to call `wake()` from
`AppState` changes to `active`, since iOS and Android suspend sockets in the
background.

**Push.** The only push today is Web Push for the PWA. Mobile has no push
service; native push (APNs/FCM) would be a new service. It is out of scope here.

## Real-device acceptance

Run this on one physical iPhone and one physical Android phone, using a
`development` build of the same commit. A gate passes only when it has been
observed on both phones.

1. The app installs, launches and renders `MobileApp` at `/`.
2. Safe areas are correct around the notch or Dynamic Island, the home indicator,
   Android gesture navigation and edge-to-edge, in both light and dark mode.
3. SVG content renders.
4. Fast Refresh works against `npm start` on the LAN.
5. `phosphor://` opens the app on its index route.
6. **Blocking:** on the tailnet, a Host handshake reaches `ready`. Record the
   Host's log line and the `Origin` the device sent. This is expected to fail
   until the Origin decision above is made and built.
7. App background → foreground reconnects through `wake()` once data wiring
   exists.
8. Sign-in is blocked: no native auth flow exists yet.
