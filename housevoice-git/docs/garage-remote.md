# HouseVoice Garage Remote — Phase 1

Open `/garage-remote/home` on your authenticated Home Assistant address.
The **Garage Remote** sidebar entry is administrator-only. On phone widths the
dashboard uses the existing kiosk resource to hide its own Home Assistant header;
the HouseVoice mark links back to Home Assistant.

## Install on iPhone

Remove the old Garage Remote icon from the iPhone Home Screen. In
**Safari**, open the [Garage Remote install page](https://housevoice.duckdns.org/local/housevoice/garage-remote-app/index.html?v=2).
Tap **Share → Add to Home Screen**, keep **Open as Web App** enabled if offered,
then tap **Add**. Open the new **Garage Remote** icon and sign in as a Home
Assistant administrator if the installed app starts with a separate session.
The icon opens the dashboard; it does not operate the door.

Check that the first launch finishes on **Garage Remote**, not Overview, and
that neither Safari's address bar nor Home Assistant's sidebar is present.
Close the web app from the iPhone app switcher and tap the Home Screen icon
again. Then leave it in the background and reopen it once more. These are physical
iPhone acceptance checks, not covered by the browser simulation.

The install page has its own Apple touch icon and manifest under
`www/housevoice/garage-remote-app/`. The manifest gives Garage Remote a separate
app ID and starts at `/local/housevoice/garage-remote-app/index.html?launch=2`.
That page replaces itself with `/garage-remote/home?kiosk`; it also sends
standalone launches of the saved install URL there if iOS ignores the manifest
start URL. A normal visit to the install URL stays on the instructions. The
same-origin `/` scope covers the installer, dashboard and normal Home Assistant
login. The dashboard itself handles sign-in and its return URL; it does not
redirect back to the installer. The versioned install and manifest URLs avoid
reusing the previous cached launch settings when reinstalling. The Home
Assistant manifest, icons, and authentication are unchanged. The `/local/`
assets contain no private data, and the dashboard still requires administrator
sign-in.

Add the icon from the install page, not from the dashboard URL: the dashboard
itself still advertises the standard Home Assistant icon. The full-bleed PNG
artwork comes directly from `garage-remote.svg`; iOS applies its own corner
mask. There is no service worker or offline control.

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
