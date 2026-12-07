# HouseVoice Garage Remote — Phase 1

Open `/garage-remote/home` on your authenticated Home Assistant address.
The **Garage Remote** sidebar entry is administrator-only. On phone widths the
dashboard uses the existing kiosk resource to hide its own Home Assistant header;
the HouseVoice mark links back to Home Assistant.

## Install on iPhone

Remove any older **Garage Remote** Home Screen icon to avoid testing the wrong
app. Keep **Garage Remote Test** as the known-good reference. In **Safari**, open
the [new Garage Remote install page](https://housevoice.duckdns.org/local/housevoice/garage-remote-ios/launch.html?entry=install).
Tap **Share → Add to Home Screen**, keep **Open as Web App** enabled if offered,
then tap **Add**. Launch from the new navy/cyan **Garage Remote** icon, tap
**Open Garage Remote**, and sign in as a Home Assistant administrator if
prompted. The link only opens the dashboard; it does not operate the door.

### Physical iPhone acceptance

1. Confirm that the Home Screen shows the navy/cyan Garage Remote icon, not the
   Home Assistant icon. Open it and confirm the standalone welcome screen has
   no Safari address bar. Tap **Open Garage Remote**, sign in if prompted, and
   confirm that Garage Remote, not Overview, opens without the Home Assistant
   sidebar.
2. Close it from the app switcher and launch it again. If iOS restores the
   dashboard, no tap is needed. If iOS starts at the welcome screen, tap the
   button and confirm the dashboard opens without another sign-in.
3. Background the app and reopen it. Confirm it remains usable and signed in.

### Launcher comparison

**Garage Remote Test** passed physical iPhone testing: the correct icon, intended
standalone start URL, same-window navigation, sign-in, and repeat launch. v3
failed on that phone: it showed the Home Assistant icon and opened Overview
after sign-in. Both used the same manual navigation link; the cause of the v3
failure was not established. The isolated launcher has not yet passed physical
iPhone acceptance. Both earlier launchers remain unchanged.

Paths in the table are relative to `/local/housevoice/`.

| Setting | Garage Remote Test | Failed v3 | Isolated Garage Remote |
| --- | --- | --- | --- |
| Manifest ID | `garage-remote-app/diagnostic/` | `garage-remote-app/` (reused) | `garage-remote-ios/` (new) |
| Install URL | `garage-remote-app/launch-diagnostic.html?entry=install` | `garage-remote-app/index.html?v=3` | `garage-remote-ios/launch.html?entry=install` |
| Manifest URL | `garage-remote-app/launch-diagnostic.webmanifest` | `garage-remote-app/manifest.webmanifest?v=3` | `garage-remote-ios/launch.webmanifest` |
| Start URL | `garage-remote-app/launch-diagnostic.html?entry=app` | `garage-remote-app/index.html?entry=app&v=3` | `garage-remote-ios/launch.html?entry=app` |
| Scope and display | `/`, `standalone` | Same | Same |
| Icon declarations | 180×180 Apple touch PNG, SVG favicon, 192/512 PNGs in manifest | Same, plus a 1024 PNG in manifest | Matches test; all four icon files copied byte-for-byte |
| HTML metadata | UTF-8, safe-area viewport, no referrer, navy theme, Apple standalone capability, **Garage Remote Test** title | Same metadata with **Garage Remote** title | Matches test except **Garage Remote** title and its own manifest link |
| Navigation | Plain same-window link to `/garage-remote/home?kiosk` | Same | Same |

The isolated page also preserves the test layout, heading icon, and link
styling. It removes the explanatory text, diagnostic fields, copy button,
clipboard fallback, diagnostics script, and their unused CSS. It does not
automatically navigate or handle credentials. Add the app from its install
page, not the dashboard. Home Assistant handles sign-in and session storage.

All three launchers are served by Home Assistant's `/local/` static route.
The live install and start pages return `200` as `text/html`; the manifests
return `200` as `application/manifest+json`. They use the same
`Cache-Control: public, max-age=2678400` policy with `ETag` and `Last-Modified`.
No per-file cache-header override is available through the static files, so
HTTP configuration is unchanged; the app uses new URLs instead. Conditional
requests using `If-None-Match` returned `304` for the isolated HTML and manifest.
None of the launchers registers a service worker. Home Assistant serves its own
worker at `/service_worker.js`; manifest scope does not register a worker or
change its scope. Neither isolated entry had a worker registered or controlling
it in a fresh Chromium profile. A tap opened same-window Home Assistant sign-in
with Garage Remote as the return URL. These checks do not reproduce iOS Home
Screen installation or establish what caused the v3 failure.

## Safety and data sources

- The persistent Lovelace card option `contact_validated` must stay `false`
  until SW1 is repaired and independently validated in the installed position.
  Editing this option requires administrator dashboard access. Only strict `true`
  enables contact-based labels; missing, unknown and unavailable contacts never
  yield **Closed**. A verified contact can distinguish closed from not fully
  closed, not fully open from partially open.
- The Phase 1 operation button is disabled in all visual states. There is no
  service, script, relay binding, or client-side actuation pathway. Zooz node
  health is independent of relay R2; R2 is listed only in diagnostics.
- The camera estimate is experimental and never changes the main door state.
  It is withheld if the worker is unavailable/offline or the last capture is
  more than 90 seconds old. A disagreement is informational. Scores are template
  match scores, not independently validated probabilities.
- The live viewer uses Home Assistant's muted `ha-camera-stream` with
  `camera.garage_fluent`, no separate endpoint or recordings. Tap video to
  enlarge; the fullscreen control uses browser fullscreen, iOS native video
  fullscreen if available, or an enlarged in-page fallback. Reconnect replaces
  the current subscription. Navigation away and hidden tabs release it.

## Deployment and maintenance

The Home Assistant storage dashboard is mirrored at `dashboards/garage-remote.json`.
It has one panel view and one independent custom card. Register
`/local/housevoice/garage-remote.js?v=1` as a JavaScript module; its source is
`www/housevoice/garage-remote.js`. Increment the query version in the resource
registry and mirror after changing the file. No existing HouseVoice module imports it.
To roll back, remove only this dashboard and its Lovelace resource entry.

Run `node --test housevoice-git/tests/garage-remote.test.mjs` from the Git root.
Run `node --test housevoice-git/tests/garage-remote-ios.test.mjs` to verify the
isolated manifest, icons, metadata, and manual link.
To run the optional isolated Chromium layout and interaction test against the
served module, set `GARAGE_REMOTE_MODULE_URL` to its full URL and
`GARAGE_REMOTE_SCREENSHOTS` to an existing artifact directory. The fixture
does not authenticate or write to any Home Assistant entities. Verify live
streaming separately on the authenticated dashboard.

Next phase: physically validate the contact, independently test the camera
estimates, and separately review a server-side, authenticated operation with
deliberate confirmation, stale-state handling and appropriate fail-closed
behavior before enabling any control.
