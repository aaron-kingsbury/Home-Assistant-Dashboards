# HouseVoice Security Cameras

## Architecture

- Reolink RLN8-410 remains the only recorder and footage store.
- Home Assistant supplies authenticated live camera streams and Reolink media-source browsing.
- `www/housevoice/security-cameras.js` is a frontend-only Lovelace card. It does not store video or credentials.
- `dashboards/security-cameras.json` mirrors the deployed storage dashboard.
- `dashboards/rollback/security-cameras-pre-phase2-20261130.json` is the recovered pre-deployment live configuration.

## Dashboard

URL: `/housevoice-cameras/live`

Views:

- **Live:** NVR-discovered online cameras using Fluent streams.
- **Playback:** camera/date/quality selection, 24-hour coverage, direct time selection, sequential playback, speed, fullscreen, and download.
- **Events:** camera/date/type filters using NVR clip metadata.

The component discovers replay-capable cameras from `media_source://reolink`. Newly available NVR channels appear without dashboard edits when the Reolink integration exposes them.

## Maintenance

1. Edit `www/housevoice/security-cameras.js`.
2. Increment its query version in `www/housevoice/housevoice-light-control.js`.
3. Increment the HouseVoice Light Control resource query version in Home Assistant and `dashboards/lovelace-resources.json`.
4. Hard-refresh a test browser and verify Live, Playback, and Events.

Temporary playback URLs are resolved only when a clip is opened and are not persisted. Metadata cache entries expire after two minutes and are bounded to 24 entries.

## Validation

Validated in authenticated Home Assistant sessions on 2026-12-01:

- Front Door channel 4 and Garage channel 5 live streams loaded from the NVR Fluent entities.
- Low- and high-resolution NVR recordings returned HTTP 200 and played in the dashboard.
- Event filtering and event-to-playback navigation worked for Garage recordings from 2026-11-29.
- Manual previous/next, ±10 seconds, speed selection, download, and recording-gap handling worked.
- Leaving Live removed active media requests; no camera-card console errors were present.
- Responsive layouts were checked at 1440×1000, 390×844, and 820×1180. The phone and tablet checks were browser-emulated, not physical-device tests.

## Limitations

- Reolink event folders identify matching recording clips; their start times are not guaranteed to be exact detection instants.
- High-resolution recordings may use H.265 and depend on client codec support. The dashboard retries a fresh signed URL and falls back to low resolution.
- The official Reolink integration currently exposes Fluent live entities for the available channels, so live view uses Fluent quality. High resolution is available for historical playback.
- The HDD sensor reports percentage used, not installed drive capacity.
