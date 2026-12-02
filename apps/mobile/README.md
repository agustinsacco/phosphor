# Phosphor mobile (iOS and Android)

An Expo app for iPhone and Android phones. Android is distributed as a signed
APK on GitHub Releases. There is no store listing or iOS release. Physical-phone
acceptance is tracked separately (see [Real-device acceptance](#real-device-acceptance)).

The default entry is the real client, not sample data. A build signs in with GitHub
through Supabase, registers itself with Control, takes a grant and talks to the
owner's enrolled Hosts directly over Tailscale. Its one shell is the shared compact
shell (`libs/client-ui`, the same as the [web client](../../docs/web-client.md)) in a
packaged WebView realm over a native broker
([Packaged realm transport](#packaged-realm-transport)). A build without valid
`expo.extra.phosphor` configuration contacts nothing. Fixture data (`__fixtures__/`)
appears only in tests and in the separate Android QA build
([tools/mobile-e2e](../../tools/mobile-e2e/README.md)).

| Piece        | Version                                  | Source                           |
| ------------ | ---------------------------------------- | -------------------------------- |
| Expo SDK     | 58 (`expo ~58.1.0`)                      | npm `latest` tag on 2026-11-28   |
| React Native | 0.88.1 (New Architecture only)           | `expo/bundledNativeModules.json` |
| React        | 19.3.0                                   | same                             |
| Router       | `expo-router ~58.0.33`                   | same                             |
| Safe area    | `react-native-safe-area-context ~5.11.1` | same                             |
| Node         | `^22.13 \|\| ^24.3 \|\| >=26`            | `expo` `engines`                 |

`npm run check:deps` (`expo install --check`) is the version gate: it must say
`Dependencies are up to date`.

## Layout

```
app/_layout.tsx          root layout: a headerless Stack on the realm's dark surface
app/index.tsx            `/`: renders WebShell
app/+native-intent.tsx   lands auth callbacks and phosphor:// links on `/`
src/shell/               WebShell: composes the native runtime, broker and review sheets
src/bridge/              the realm transport and the Hermes broker (src/bridge/STATE.md)
src/native/              account, Control client, push, approvals, Live Activity, native ports
src/data/                the verified Host transport and its grants
webview/                 the realm: the shared compact shell behind a forwarding window.phosphor
modules/phosphor-socket/ local Expo module: an Origin-less WebSocket (iOS and Android)
modules/phosphor-webview/ local Expo module: the realm's WebView and asset loader
test/                    Jest suites (tests cannot live in app/: every file there is a route)
metro.boundary.js        what Metro may bundle from the repository (below)
```

Expo Router's own root (`ExpoRoot`) already mounts the one `SafeAreaProvider`, so
no layout or screen adds another; read insets with `useSafeAreaInsets()` or
`SafeAreaView`. `test/routes.test.tsx` fails if an upgrade drops it.

## Setup

The app has its own install and lockfile. The root `npm ci` and `postinstall` do
not touch it, but the root `npm run typecheck` and `npm test` need it
([Testing](../../docs/testing.md#install-and-run)).

```bash
npm ci --prefix apps/mobile
npm run typecheck --prefix apps/mobile   # tsc for app + tests
npm test --prefix apps/mobile            # Jest (jest-expo)
npx vitest run apps/mobile/src           # from repo root: account, transport, push and model tests
npm run check:deps --prefix apps/mobile  # Expo SDK version check
npm run bundle --prefix apps/mobile      # Metro + Hermes bundles for iOS and Android, no native tools
```

CI runs the install, `npm test -- --runInBand`, `npm run bundle`, both tsc projects
(through the root typecheck) and the Vitest files (through the root `npm test`).
When Nx reports Mobile affected, CI also packages the realm and assembles an
arm64 Android release APK with the debug key. That APK is not published.

`npm start` serves a **development build** (`expo-dev-client`), not Expo Go: the
app needs native modules Expo Go does not have (`modules/phosphor-socket`,
`expo-secure-store`, `expo-local-authentication`, `expo-widgets`). Build one of
two ways:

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

## Android releases

After green push CI on `main`, [Mobile Release](../../.github/workflows/release-mobile.yml)
compares the validated commit with the newest `mobile-vX.Y.Z` tag. If Nx
reports Mobile affected, the workflow packages the WebView realm and builds a
signed APK and AAB from that commit. The version advances one patch by default;
for a larger bump, dispatch from `main` with a higher version. Exact-SHA CI and
scope still apply. Automatic runs respect the `Skip-Release: true` trailer.

On a Pixel, open the repository's [GitHub Releases](https://github.com/agustinsacco/Phosphor/releases)
on the phone, choose the newest `mobile-vX.Y.Z` entry, and download
`Phosphor-X.Y.Z.apk` (not the AAB). Open the downloaded APK and, when Android
prompts, allow **Install unknown apps → Allow from this source** for the app
opening it (e.g. Chrome or Files). Then tap **Install**. You can turn that
permission off afterward. Download updates from the same page, not the
repository's Desktop `latest` URL. A previous debug-signed install of the same
package must be uninstalled first (which clears its local data).

### One-time signing setup (repository owner)

Use Bash, `gh` authenticated as a repository admin and JDK 17. Keep an encrypted
backup of the keystore and password: Android updates require the same signing
key. Generate the key **once** in a private directory outside this repository:

```bash
umask 077
repo=agustinsacco/Phosphor
mkdir -p "$HOME/.local/share/phosphor-signing"
keystore="$HOME/.local/share/phosphor-signing/android-release.p12"
keytool -genkeypair -storetype PKCS12 -keystore "$keystore" \
  -alias phosphor-android -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Phosphor Android'
gh api --method PUT "repos/$repo/environments/android-release" >/dev/null
base64 < "$keystore" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64 --env android-release --repo "$repo"
printf '%s' phosphor-android | gh secret set ANDROID_KEY_ALIAS --env android-release --repo "$repo"
read -r -s -p 'Keystore password: ' password; printf '\n'
printf '%s' "$password" | gh secret set ANDROID_KEYSTORE_PASSWORD --env android-release --repo "$repo"
printf '%s' "$password" | gh secret set ANDROID_KEY_PASSWORD --env android-release --repo "$repo"
unset password
```

In **Settings → Environments → android-release**, restrict deployments to
`main` (and configure approval if wanted). The password commands use the same
password for both entries because this recipe uses PKCS12. The workflow
creates `ANDROID_KEYSTORE_PATH` on the runner, checks all four secrets and
compares both artifacts' signatures with the release certificate before upload.
The APK certificate SHA-256 appears in the workflow log; `checksums.txt` in
the release lists both file hashes. Neither the keystore nor the passwords are
committed or published.

## Packaged realm transport

The app hosts the shared compact shell in the packaged realm (`src/shell/`).
`WebShell` composes the native runtime, the trusted reviewer and ops guard, and the broker
(`src/shell/compose.ts`), then mounts `RealmShell` with the native `ReviewModal` above it.
Broker preferences persist in the app's document directory (`src/bridge/broker-storage.ts`).
External links open after a native "Open in browser?" confirmation. Saves write to a
private, OS-evictable cache directory and open the native share sheet. The existing
Host transfer and bridge envelope caps still apply; previews stop at the phone's
12 MB cap. The packaged realm starts on the dark window surface and reports only
its effective light/dark paint to native chrome, not through the broker.

`webview/` is the realm itself: `main.tsx` installs a forwarding `window.phosphor`
(`webview/src/stub.ts`) before any UI loads, then renders `CompactApp` with the Expo
platform. The page holds no credential, grant or verdict. It speaks bridge v1 only
(`webview/src/wire.ts`), serves the image clipboard itself, provides the optional
`window.phosphor.device` port (save and haptic cross as `device.effect`,
`webview/src/device.ts`), and sends approvals
(`confirm.approve`/`confirm.deny`, and every reply to a confirm or select dialog it
was shown) as `approval.review` references for native review
(`webview/src/approvals.ts`). Its
Vite build refuses broker, remote-adapter, Host-transport and test-fake modules, and
its CSP is the native loader's (`test/realm-policy.test.ts`). Build it with
`npm run build:webview` before any native build; it needs the repository's root
install, never `apps/web`. On sign-out
or an owner change the shell unmounts the realm, deletes the WebView's data store
(`clearRealmStorage`) and only then loads the next document; if the clear fails, no
document opens until the app restarts. `webview/playwright.config.ts` runs the real entry in
Chromium and WebKit over an in-page fake broker and the shared fake Host.

Before prebuild, put the realm build in
`webview/dist` or set `PHOSPHOR_REALM_DIST` (absolute or relative to this app).
Without either, the prebuild fails ("The WebView realm is not built"), so no build
ships without its shell; the realm path must contain `index.html`. EAS cloud builds
are not supported yet: `eas.json` runs no realm build and `webview/dist` is ignored, so
they fail at prebuild ([known issues](../../docs/known-issues.md)). Build locally or
through the release workflow, which builds the realm first. The config plugin copies only regular package files,
generates one manifest with exact paths, document routes and CSP for both native
loaders, and replaces stale native copies on prebuild. It rejects overlapping
source and destination directories before copying.
The build needs root-relative assets for deep document reloads. It does not use
Metro, the PWA build, an embedded browser login, or downloaded realm assets.

Android serves `https://appassets.androidplatform.net/` using `WebViewAssetLoader`;
iOS uses `phosphor-app://bundle/` and `WKURLSchemeHandler`. The native views admit
only bundled document routes, disable WebView inspection, and check both origin
and frame before passing messages. Android's view pads the WebView by the system bars and
display cutout (and the keyboard), which works on every WebView version, including those whose
`env(safe-area-inset-*)` reads 0; the realm then zeroes the shared shell's `--px-safe-*`
tokens (`webview/src/insets.ts`) so a WebView that also reports `env()` insets does not
count them twice. iOS's view is edge to edge and leaves the insets to `env()`.
The realm's own CSP must deny network access;
the views also block non-bundle resource requests. Android Back crosses the typed
transport and Android's file input opens the system document picker. See the
[transport contract](src/bridge/STATE.md) for wire and lifecycle rules.

`createBroker` (`src/bridge/broker.ts`) serves the realm from Hermes. It composes
`@phosphor/remote-api` with the native account, Bearer Control and the Noble identity.
`src/bridge/channels.ts` decides every IPC channel for the phone:

- Terminal, file writes, machine configure, Brain and live HTML previews are refused.
- Machine management (enroll approve, rename, reach, remove) goes to Control.

Credentials and grants never cross the bridge. `WebShell` mounts the broker; its fencing, page-storage and background rules are in
[STATE.md](src/bridge/STATE.md#broker).

## What the app does

**Configuration.** `app.json` `expo.extra.phosphor` holds public values only: the
Control origin, Supabase's URL and publishable key, and `nativePush` (`false`).
`src/native/config.ts` refuses a secret key, a non-https origin or a malformed flag.

**Sign-in.** The realm's sign-in screen asks the broker; native code runs GitHub through Supabase PKCE in the system browser
(`expo-web-browser`: ASWebAuthenticationSession on iOS, a Custom Tab on Android),
returning to `phosphor://auth/callback` (`src/native/sign-in.ts`, `gotrue.ts`). The
refresh token is the one remembered secret, in `expo-secure-store` (Keychain,
this device only; Android Keystore, excluded from backups). Access tokens stay in
memory. Sign-out revokes this install's Control client and the Supabase session.

**Control.** The phone sends its Supabase access token as Bearer
([Control plane](../../docs/control-plane.md)). It registers one client per sign-in
through `POST /api/v1/clients`, which Control records as `kind: desktop`, keeps the id
with the session and registers again only when Control reports it revoked or
unknown (`client-registration.ts`). Grants come from `POST /api/v1/grants`.

**Host connection.** `src/data/` uses `@phosphor/host-client`'s connection with a
mobile `IdentityCrypto`: randomness from `expo-crypto`, Ed25519 verification and
SHA-256 from `@noble` (Hermes has no WebCrypto). The Host admits a WebSocket
with no `Origin` or exactly the web app's origin
(`apps/host/src/api/browser-origin.ts`), and React Native's own WebSocket always
adds one. So the phone dials through `modules/phosphor-socket`
(URLSessionWebSocketTask on iOS, OkHttp on Android), which sends no `Origin` and
uses the platform's default TLS trust. `hostEndpoint` accepts only
`https://*.ts.net`, so the phone must be on the tailnet (the Tailscale app with
MagicDNS). Each Host session lives only while the app is in the foreground and
online (`lifecycle.ts`, `src/data/host-transport.ts`): leaving either state closes
it, and returning dials again with a fresh grant.

**Shell.** The shared compact shell, as the [web client](../../docs/web-client.md)
runs it: lanes across machines, chat, the controller take-over, model changes, diffs,
files, artifacts, the library and settings. `src/bridge/channels.ts` decides which
of its channels the phone serves (terminals, file writes and Brain are refused).

**Approvals.** Approving needs the app in the foreground and a fresh system
strong biometric prompt (`approval.ts`). Passcode fallback is disabled, and
approval is unavailable without enrolled strong biometrics. A notification, a Live Activity or a
link only opens the app; none of them approves anything.

The WebView never decides. It asks for a review by reference
(`approval.review{ref}`: a machine ask's `confirmId`, or a lane dialog's id) and gets back
only the outcome. The page's own Cancel (or Escape, or Back) on a confirm or select only
hides it: nothing goes to the Host and no review opens, so the dialog stays pending and
can be opened again from its lane or Home's Needs you. Trusted code in `src/native/approvals/` re-reads the authoritative state
itself: `confirm.info` over the broker's own Host session for machine asks and Host-bound
dialogs, and the broker's lane projection for other dialogs. It shows that text in its own
modal (`ReviewModal.tsx`): **Deny** and **Approve** for a confirm, or one row per option of a
select in the request's own words, then Cancel. Every choice, Deny and a select's
deny-like option (the permission gate's "No") included, needs the biometric: no label proves
what an answer does. Only Cancel, which sends nothing to the Host, skips it. Before sending, it checks again that the
owner, client, document, epoch, Host connection and its incarnation, lane fence and
controller, and the deadline are unchanged. Only then does it send the exact answer once,
with replay off. If the answer may have reached the Host but its receipt was lost, one
`confirm.info` read settles a machine ask or a Host-bound dialog; anything it cannot settle is
**unknown** ("Not confirmed. Check the request before retrying."), never a resend. A review that ends
**changed** logs a reason code (for example `pin-lost:fence` or `receipt-rejected`, never the
request's text or ids) to the device log, so the paths can be told apart. Background,
sign-out, an owner or document change, or the deadline cancels an open review and closes its
sheet; a cancel reopens a dialog only while it is still pending in the same document. A relay
batch can be denied here but not approved. A timed dialog whose age is unknown, because it came
from a snapshot or from replay after a reconnect, offers only its deny.

Every realm route to a decision is refused: `ops:run` `confirm.approve` and `confirm.deny`,
any reply to a confirm or a select (a value, `confirmed` or a cancellation, since cancelling a
Host-bound confirm denies it on the Host), a reply to a dialog the broker does not know, and
every Brain channel and `brain.*` op. Input and editor replies stay ordinary. The broker's
`src/bridge/ops-guard.ts` refuses decision ops, `confirmed` replies and Brain before the remote
adapter; the review's `ApprovalPort` refuses all of them again inside it, together with the
other confirm and select replies. The guard also admits only reads and a short list of lane,
routine, folder and archive writes.

**Live Activity (iOS).** Not shown today. `src/native/live-activity.ts` draws one
activity with running and waiting counts only (`runtime.laneActivity.show`), with no
ActivityKit push (`expo-widgets` `enablePushNotifications: false`). Its only caller was the
retired React Native shell; the WebView shell calls only `laneActivity.end()` on dispose
([future features](../../docs/future-features.md)).

## Native push

The code path exists end to end and is **off**. Control relays: a phone registers its
platform token on its own Control client, a Host tells Control "this owner has
attention" with `{v, kind, ref}`, and Control sends a generic alert through APNs or
FCM ([Control: Native push](../../docs/control-plane.md#native-push),
[Host: Native push relay](../../docs/host.md#native-push-relay)).

- `nativePush: false` in `app.json`, so the runtime has no `register` and nothing
  asks for notification permission or reaches Control.
- The opt-in has no screen yet. `src/native/push.ts` (`runtime.push.enable` /
  `disable`) asks for the permission and sends the platform token (APNs or FCM, never
  an Expo push token) to `PUT /api/v1/clients/:id/push`, or reports `unavailable`
  without an APNs entitlement or Firebase configuration. Its only caller was the
  retired React Native shell's Settings
  ([future features](../../docs/future-features.md)).
- A notification is generic ("A lane needs your input.") with data `{v, kind, ref}`.
  It names no lane, machine, title or content. With `nativePush: true`, tapping it
  opens the current account's Home (`WebShell`'s `bindRealmLinks`), whose Needs you
  lists the requests this account may act on. The tap approves nothing.

## Tests: fixture or real

Nothing below runs on a phone or against a deployed Control, Supabase, APNs or FCM.

| Suite                                                                | Runs against                                                                                                                                                                                 |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile/test/*` (Jest, jest-expo)                               | Mocked native modules. `web-shell` and `realm-shell` mount the shell over a mocked WebView; `native-runtime` composes the real runtime from `app.json` with fake ports and no network        |
| `apps/mobile/src/**/*.test.ts` (Vitest)                              | Pure logic with fake ports: account, sign-in, Control client, socket bounds, push opt-in, approval gate, transport against `@phosphor/shared` fake Hosts                                     |
| `npm run bundle`                                                     | Real Metro and Hermes bundles for both platforms; no native build, nothing executed                                                                                                          |
| `apps/control/src/push/*.test.ts`                                    | The real APNs and FCM senders against a local cleartext HTTP/2 gateway and a fake Google token endpoint, with generated keys; signatures verified                                            |
| `apps/control/src/routes/native-push.test.ts`                        | Control's push routes with a fake database and sender                                                                                                                                        |
| `apps/host/src/push/native-relay.test.ts`                            | The Host relay with a fake Control client                                                                                                                                                    |
| `supabase/tests/control_native_push.test.sql` (`test:control-db`)    | The real migration on the isolated local `phosphor-control-test` Supabase stack                                                                                                              |
| `apps/control/src/routes/stack.test.ts` (`test:control-stack`)       | Control with real local Supabase Auth and RPC, fake GitHub sign-in, signed Host requests and a **recording** push sender (no provider)                                                       |
| [tools/mobile-e2e](../../tools/mobile-e2e/README.md) (manual, local) | A release APK of a separate QA package on an emulator, with an in-process fake Control and fake Host and no network. Not a real sign-in, WSS connection, push, biometric approval or iOS run |

## What still needs deployment

None of this is done or verified by the repository:

1. **Sign-in redirect.** `phosphor://auth/callback` must be in the hosted Supabase
   project's redirect allowlist for native sign-in to complete.
2. **Control.** A Control image with the push routes, and the
   `20261129120000_control_native_push.sql` migration applied to the hosted
   project through the reviewed migration process
   ([Control: hosted migrations](../../docs/control-plane.md#control-directory-schema)).
   Push stays off until the provider credentials reach the pod, and the
   `.infra/phosphor-site` manifests and the Deploy Site workflow do not pass them
   yet ([Control: Native push deployment](../../docs/control-plane.md#native-push-deployment)).
3. **Host.** A Host release that contains the relay. Older Hosts never notify.
4. **App build.** `nativePush: true`, an APNs key for the `works.phosphor.mobile`
   topic, an iOS provisioning profile with push, and for Android a Firebase project
   whose `google-services.json` is set as `android.googleServicesFile` (`app.json`
   has none).
5. **Distribution.** A store or TestFlight / Play internal track configuration.
   `eas.json` has development and preview profiles only.

## Code boundaries

The mobile bundle may use repository code only from `@phosphor/shared`,
`@phosphor/host-client` and `@phosphor/remote-api` (the broker's remote adapter).
`metro.boundary.js` enforces this in Metro's `resolveRequest`, so a violation fails
`npm start` and `npm run bundle`:

- `@phosphor/shared/*`, `@phosphor/host-client/*` and `@phosphor/remote-api` resolve
  through the package's `exports`. An unexported subpath is refused.
- Every other `@phosphor/*` package and the `@/` and `@shared/` aliases are refused.
- Node built-ins (`fs`, `node:crypto`, …) are refused from app and library source.
- Test-only files (`*.test.*`, `__fixtures__/`, `host-protocol-testing`) are refused.
- npm imports made by those libraries resolve from `apps/mobile/node_modules`, never
  from a `node_modules` above `libs/`. So `apps/mobile/package.json` declares the
  libraries' npm dependencies at the same ranges (`typebox`, `luxon`,
  `cron-parser`), and `tsconfig.json` `paths` points tsc at them.
  `test/shared-dependencies.test.ts` checks both.
- `webview/` (the realm, built by Vite) is refused and blocked from Metro's crawl.
- Metro watches only `libs/shared`, `libs/host-client` and `libs/remote-api`. Expo's
  `tsconfigPaths` is off, so Metro resolution has one owner: the boundary.
- The broker in `src/bridge/` imports `@phosphor/remote-api`, which the boundary admits.

## Real-device acceptance

None of these has been observed yet. Run them on one physical iPhone and one
physical Android phone, using a `development` build of the same commit. A gate
passes only when it has been observed on both phones.

1. The app installs, launches and shows sign-in at `/`.
2. Safe areas are correct around the notch or Dynamic Island, the home indicator,
   Android gesture navigation and edge-to-edge, in both light and dark mode.
3. GitHub sign-in completes through the system browser and returns to the app
   (needs the redirect allowlist above).
4. On the tailnet, a Host handshake reaches `ready` through `phosphor-socket`. Record
   the Host's log line and confirm the request carried no `Origin`.
5. Backgrounding the app or turning on airplane mode closes the Host session;
   returning reconnects it.
6. An approval succeeds only after the biometric prompt; a passcode-only device cannot approve.
7. With a push-enabled build that has an opt-in screen (none yet) and a configured
   Control: opting in registers the device, a lane needing input shows the generic
   alert, and the tap opens Home without approving anything.
