# HouseVoice Security Cameras

## Architecture

- Reolink RLN8-410 remains the only recorder and footage store.
- Home Assistant supplies authenticated live camera streams and Reolink media-source browsing.
- `www/housevoice/security-cameras.js` is a frontend-only Lovelace card. It does not store video or credentials.
- `dashboards/security-cameras.json` mirrors the deployed storage dashboard.
- `dashboards/rollback/security-cameras-pre-phase2-20261130.json` is the recovered pre-deployment live configuration.
- `dashboards/rollback/security-cameras-pre-phase3-84e4245.json` is the Phase 2 dashboard checkpoint used before the Phase 3 playback work.

## Dashboard

URL: `/housevoice-cameras/live`

Views:

- **Live:** NVR-discovered online cameras using Fluent streams.
- **Playback:** camera/date/quality selection, selectable 30-minute or 1-hour recording groups, coverage and gap summaries, clip expansion, direct recording-time selection, cross-clip transport, custom scrubbing, browser-supported speeds through 16×, fullscreen, and download.
- **Events:** camera/date/type filters using NVR clip metadata.

The component discovers replay-capable cameras from `media_source://reolink`. Newly available NVR channels appear without dashboard edits when the Reolink integration exposes them.

## Maintenance

1. Edit `www/housevoice/security-cameras.js`.
2. Increment its query version in `www/housevoice/housevoice-light-control.js`.
3. Increment the HouseVoice Light Control resource query version in Home Assistant and `dashboards/lovelace-resources.json`.
4. Hard-refresh a test browser and verify Live, Playback, and Events.

Temporary playback URLs are resolved only when a clip is opened and are not persisted. Metadata cache entries expire after two minutes and are bounded to 24 entries.

The Reolink playback proxy does not advertise HTTP byte-range support. If a requested seek is not already buffered, the card resolves a new authenticated NVR subclip beginning at that recording timestamp. The original five-minute recording remains authoritative; this does not transcode, copy, or retain footage.

## Validation

Validated in authenticated Home Assistant sessions on 2026-12-02:

- Front Door channel 4 and Garage channel 5 live streams loaded from the NVR Fluent entities.
- Low- and high-resolution NVR recordings returned HTTP 200 and played in the dashboard.
- Event filtering and event-to-playback navigation remained available.
- The custom scrubber opened exact NVR subclips, updated elapsed and recording time, and did not report unsupported native seeks as successful.
- Previous, next, −10 seconds, +10 seconds, +30 seconds, automatic advancement, and backward/forward clip-boundary transitions worked.
- 0.5×, 1×, 1.5×, 2×, 4×, 8×, and 16× were accepted by Chrome; 16× persisted across a seek and automatic clip advancement.
- 30-minute and 1-hour grouping, gap summaries, selected-interval highlighting, individual clip expansion, and the 24-hour position marker worked.
- Leaving Playback for Live or Events stopped the playback element; no camera-card JavaScript errors were present.
- Responsive layouts were checked at 1440×1000, 390×844, and 820×1180. The phone and tablet checks were browser-emulated, not physical-device tests.
- Review captures are in `review/security-cameras/`.

## Limitations

- Reolink event folders identify matching recording clips; their start times are not guaranteed to be exact detection instants.
- High-resolution recordings may use H.265 and depend on client codec support. The dashboard retries a fresh signed URL and falls back to low resolution.
- The Reolink proxy returns chunked HTTP 200 responses without `Accept-Ranges` or `Content-Range`; unbuffered seeks therefore reopen an NVR subclip and may briefly buffer.
- High playback rates depend on browser decoding and NVR/network throughput, so 8× or 16× can pause while buffering.
- The official Reolink integration currently exposes Fluent live entities for the available channels, so live view uses Fluent quality. High resolution is available for historical playback.
- The HDD sensor reports percentage used, not installed drive capacity.
