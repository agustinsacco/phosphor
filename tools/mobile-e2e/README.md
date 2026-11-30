# Local Android acceptance (Apple Silicon)

Run from the committed checkout with JDK 17, Node 22.13+, Python 3, Homebrew
command-line tools and the installed API 36 Google APIs arm64 image. First build
requires network for npm, Gradle, Maven and Android SDK build packages (several
GB). No EAS, dev server, test account, local Host or real sign-in is used.

```bash
here=tools/mobile-e2e
state=$("$here/device.sh" state)
"$here/build.sh" >"$state/build.raw" 2>&1  # tsc, Expo prebuild, Gradle, APK isolation checks
"$here/device.sh" start
python3 "$here/flow.py"
"$here/device.sh" stop
```

- The AVD name is derived from the checkout path. Commands check its name **and**
  serial. `E2E_EMULATOR_PORT` selects a free even console port (default 5584).
  `E2E_INSTALLED_SDK` and `E2E_COMMANDLINE_TOOLS` override the installed SDK root
  and command-line `latest/` directory. No global device resets or license prompts.
- `build.sh` regenerates a short, private staging tree from `git archive HEAD`.
  Only there does `stage.py` install an in-process PKCE/Control peer and shared
  fake Host at the native ports. The fake Host grants `skills.read` and serves one
  synthetic model (`qa-echo`), so Home can start a lane; a prompt gets the fake's
  scripted reply. The app still runs its own entry, account,
  Keystore, registration, fingerprint/signature verification, subscriptions,
  receipts, lifecycle and local authentication. APK package `works.phosphor.mobile.qa`
  cannot open network sockets; the production entry has no QA flag or launch
  argument. The harness checks the package, permission and revision in the APK.
- `build.sh` builds the WebView realm in the staging tree, from the committed libraries
  and the checkout's root install (never `apps/web`), and fails if it produced no
  `index.html`.
- `flow.py` drives the shared compact shell inside the WebView through Android's
  accessibility tree: sign-in, Home, a cold restore, New lane with the keyboard, a lane
  started offline that the broker refuses to send (and Home later lists only the lane
  started back online), an approval the page hands to the native review sheet (`match(..., native=True)` requires
  that no WebView is on screen), a prompt and its reply, Android Back through the page
  history and out of the app, and a second account's isolation.
- `bench/` compares the PWA's latency with the realm's on the owned device
  ([bench/README.md](bench/README.md)).
- UIAutomator locates elements by app package and visible/accessibility label;
  taps use the returned bounds. The test clears **only** the QA package,
  toggles airplane mode on its owned AVD and restores it, and verifies approval
  **refusal** on a device without enrollment. It is not a successful biometric
  approval, real GitHub login, native WSS test, real machine mutation, or iOS run.
- `state/evidence/<UTC>/` holds the QA screenshots and allowlisted JSONL steps,
  including the actual APK hash, source commit, cold activity time and failure
  location. Do not publish `*.raw`, UI dumps or raw logcat. A launcher image or
  Gradle success alone is not an app acceptance result.
