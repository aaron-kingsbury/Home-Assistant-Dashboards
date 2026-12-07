# HouseVoice Garage Remote — Phase 1

Open `/garage-remote/home` on your authenticated Home Assistant address.
The **Garage Remote** sidebar entry is administrator-only. On phone widths the
dashboard uses the existing kiosk resource to hide its own Home Assistant header;
the HouseVoice mark links back to Home Assistant.

## Install on iPhone

Remove any older **Garage Remote** icon, but keep **Garage Remote Test** until
production passes on the physical iPhone. In **Safari**, open the
[Garage Remote v3 install page](https://housevoice.duckdns.org/local/housevoice/garage-remote-app/index.html?v=3).
Tap **Share → Add to Home Screen**, keep **Open as Web App** enabled if offered,
then tap **Add**. Launch from the new navy/cyan **Garage Remote** icon, tap
**Open Garage Remote**, and sign in as a Home Assistant administrator if
prompted. The link only opens the dashboard; it does not operate the door.

### Physical iPhone acceptance

1. Open the Home Screen app and tap **Open Garage Remote**. If prompted, sign
   in. Confirm that Garage Remote, not Overview, opens without Safari's
   address bar or the Home Assistant sidebar.
2. Close it from the app switcher and launch it again. If iOS restores the
   dashboard, no tap is needed. If iOS starts at the welcome screen, tap the
   button and confirm the dashboard opens without another sign-in.
3. Background the app and reopen it. Confirm it remains usable and signed in.

The separate **Garage Remote Test** app passed the physical iPhone check using
a plain same-window link to `/garage-remote/home?kiosk`, including sign-in and
a repeat launch. The previous production launcher used `location.replace()`
at startup and failed on the phone; the underlying cause was not established.
v3 uses the same plain link as the test app and has no launch script or
automatic redirect. Production iPhone acceptance is separate from browser tests.

The launcher and manifest live under `www/housevoice/garage-remote-app/`. v3
keeps the production app ID, Apple touch icon, `standalone` display mode, and `/`
scope, which covers the welcome screen, dashboard and normal Home Assistant
sign-in. The versioned manifest starts at `index.html?entry=app&v=3`. The install
URL and start URL both show the same welcome screen if iOS launches either
one instead of restoring the dashboard. Home Assistant handles login, return
navigation and session persistence; the launcher does not handle credentials.
Add the icon from the install page, not the dashboard. There is no service
worker or offline control.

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
To run the optional isolated Chromium layout and interaction test against the
served module, set `GARAGE_REMOTE_MODULE_URL` to its full URL and
`GARAGE_REMOTE_SCREENSHOTS` to an existing artifact directory. The fixture
does not authenticate or write to any Home Assistant entities. Verify live
streaming separately on the authenticated dashboard.

Next phase: physically validate the contact, independently test the camera
estimates, and separately review a server-side, authenticated operation with
deliberate confirmation, stale-state handling and appropriate fail-closed
behavior before enabling any control.
