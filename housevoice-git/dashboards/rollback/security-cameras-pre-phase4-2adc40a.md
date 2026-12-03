# Security Cameras Phase 4 rollback

- Committed baseline: `2adc40a`. The storage dashboard is unchanged from `dashboards/security-cameras.json` at that revision.
- Home Assistant backup: **Before HouseVoice Security Cameras Phase 4**, local backup `4415b289` (includes Home Assistant).
- Before Phase 4, the live resource was `housevoice-light-control.js?v=15`, importing `security-cameras.js?v=10`. That state contained an uncommitted garage-contact indicator. Preserve that indicator: revert only Phase 4 code and use a new cache suffix for both scripts. Do not replace the whole live card with the committed baseline.
- Disable/remove only the Phase 4 doorbell automation, if installed. Per-browser preferences are inactive without the automation and can be cleared from the doorbell settings.
