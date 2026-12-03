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

## Phase 4: review and monitoring

The storage dashboard and its three views did not change. The resource mirror
loads `housevoice-light-control.js?v=19`, which imports `security-cameras.js?v=14`.

- **Timeline:** 24h, 6h, 1h and 15m. Zoom around the playhead, use Earlier/Later,
  drag horizontally to pan, or tap the timeline to seek. Dragging does not fetch
  footage. Times follow the Home Assistant timezone; they are the clock times
  reported by Reolink, not the burned-in camera overlay. Hatched DST intervals
  indicate missing/repeated times; the NVR API cannot distinguish the two
  occurrences of the fall-back hour. Timeline seeks and custom exports do not
  guess an occurrence. The day view ends at local midnight; change date for
  the next day.
- **Detections:** Expand **Detection markers** to fetch the NVR's filtered
  recording ranges. Person is amber, Vehicle blue, Animal purple, Motion gray,
  Doorbell red. Colours can be filtered separately; click a range to open footage.
  Overlapping ranges of the same type are combined. Even short ranges are
  recording bounds, not verified detection instants. In synchronized review,
  markers are for the camera chosen in the primary dashboard selector.
- **Synchronized review:** Choose 2 cameras (or 4 when at least 4 channels are
  discoverable). Use the same date and a shared playback clock, controls, and
  timeline; each tile has enlarge and snapshot. Secondary cameras start muted.
  The existing HA proxy allows only one NVR download at a time, so sync mode
  downloads short Low/Fluent subclips sequentially into current/next buffers in
  the browser. These are not recordings or server-side archives. A missing tile
  reports its gap or failure without disabling the other cameras. Pause/seek
  and buffer boundaries may briefly stop playback. Closing or hiding the
  playback view releases its buffers and cancels its transfers. Competing
  browser tabs or an export may interrupt the shared NVR proxy.
- **Export and snapshot:** Use **Export footage** or the existing **Download**
  button. The range can span midnight and is limited to one hour per request
  and 96 MiB per segment. Availability gaps and multiple MP4 files are shown
  explicitly. Download one segment at a time; the NVR may return extra material
  from a nearby keyframe or return a different duration. A historical snapshot
  is the current decoded frame at native source size, or an error if blocked
  by the browser. Live enlargement downloads the Home Assistant camera image,
  which is a current still rather than necessarily the exact displayed frame.
  The fullscreen wrapper has a snapshot button where supported; native mobile
  fullscreen frames may not offer that overlay. Nothing is archived on the host.
- **Diagnostics:** The global recording switch gives an inferred connectivity
  state. Per-channel recording settings and HDD utilization come from HA.
  History dates are lazy-loaded per camera and never treated as true retention,
  since the integration queries only 31 days (which can touch 32 calendar dates).
  Disk health, capacity, used/free bytes and overwrite are not exposed by this
  installation's HA integration; verify those in the Reolink NVR console. High
  disk utilization by itself is not a failure on a circular recorder.

### Keyboard shortcuts

Focus the recording video. Shortcuts do not intercept text entry, selectors,
buttons, or HA navigation outside the camera player.

| Key | Action |
| --- | --- |
| Space | Play/pause |
| ← / → / Shift+→ | −10s / +10s / +30s |
| ↑ / ↓ | Increase/decrease supported speed |
| F / M / S | Fullscreen / mute / snapshot |
| Home / End | Start / end of current recording |
| Esc | Browser-native fullscreen exit or modal dismissal |

### Doorbell preview (off by default)

The automation [`HouseVoice Doorbell Preview`](dashboards/doorbell-preview-automation.json)
uses `binary_sensor.front_door_visitor_2`. It does not navigate, wake, or call a
display. It is installed disabled, and its `initial_state: false` returns it
to disabled on restart. To enable it:

1. On the Parents display itself, open `/parents-room/home?doorbell-settings=1`
   (or the same query parameter on its Parents Room browser dashboard), enable
   **Enable on this display**, and select **Done**. Preferences are local to
   that browser profile and room. Opt in only on displays that should show it.
2. In HA Automations, enable **HouseVoice Doorbell Preview**. To disable it
   globally, turn the automation off; to disable it on only one display,
   reopen its preferences and uncheck the box.
3. Cora `/kids-rooms/home?doorbell-settings=1` and Graham
   `/kids-rooms/grahams-room?doorbell-settings=1` are optional and default off.
   Kitchen will need a dashboard path and its own verified availability,
   voice, alarm, and music entities; do not add a Kitchen rule before then.

Preview uses the muted Front Door Fluent stream. It closes after 30 seconds,
on dismissal, or if the active display is no longer eligible. It won't open
during quiet hours (9 PM–7 AM HA time), with the screen off, with active
Walkie/Assist/music/timer/alarm, or when known display signals indicate busy
or unavailable. Near-duplicate triggers are suppressed. The shared paused
kids timer also suppresses previews as a precaution. Use **Test doorbell
preview here** in Security Cameras diagnostics to simulate in that browser
only; it does not toggle any entity or physical display.

### Phase 4 validation — 2026-12-03

- Chrome DevTools: real recordings from Front Door (4) and Garage (5);
  Reolink detection ranges for both cameras; marker selection, independent
  Motion filter, four zoom levels, click-to-seek and shared +30s/rate controls.
- Two-camera Chrome review: both tiles advancing at 1× and 2×; one observed
  session reported **0.05 s peak** media-clock drift. This calculation uses
  requested clip start plus browser media time, not optical frame matching.
  It does not prove frame accuracy. Four channels and sustained high-speed
  synchronous playback were not tested on this two-channel installation.
- Garage custom export at 08:04:49–08:05:12 produced two individual buttons,
  and both downloads were initiated. Chrome decoded the first frame of the
  second downloaded blob at 640×360, duration 19.8 s for a 16 s request; the
  UI reported the difference. Browser-local decode is not a full stream
  integrity test. Midnight and both DST transitions passed focused unit tests,
  not a real cross-midnight export.
- Space, speed-up, Shift+Right and snapshot exercised in Chrome. The Garage
  historical snapshot came from the displayed 640×360 frame. Front Door live
  enlargement downloaded a current HA camera image. Sync snapshot invoked;
  fullscreen/mobile snapshot coverage was not separately verified.
- Browser-only doorbell simulation opened with the Front Door image;
  enlarge, dismiss and auto-close returned to the same dashboard. HA read-back
  confirmed the automatic automation was `off` and never triggered. No physical
  family display or actual visitor trigger was tested.
- System diagnostics returned online, global/channel recording on, HDD about
  96.6% utilized; Front Door listed 13 days and Garage 7 within the queried
  window. Front Door had unlisted dates; the UI does not label this disk failure.
- Layout captures at desktop, 390×844 and 820×1180 are in
  [review/security-cameras](review/security-cameras/). Phone/tablet were Chrome
  emulations, not physical devices. Checked both Live and Events continued to
  render. An unrelated disconnected-resource console message may appear.

Supervisor's **HA Core container** snapshots on the Dell are point samples,
not whole-host performance or isolated benchmarks. Network counters were
always returned as zero, so no meaningful Dell-wide bandwidth result was
available. Synchronized review exposes completed MP4 payload bytes in the UI.

| Scenario | Core CPU | Core memory (MiB, rounded) |
| --- | ---: | ---: |
| Idle baseline | 0.39% | 1,011 |
| One Fluent live preview | 1.31% | 1,075 |
| Single historical playback | 0.85% | 1,140 |
| Two historical cameras | 0.60% | 993 |
| After leaving Security Cameras | 0.60% | 1,066 |

The rollback checkpoint and backup reference are in
[`security-cameras-pre-phase4-2adc40a.md`](dashboards/rollback/security-cameras-pre-phase4-2adc40a.md).
