# Philips TV doorbell overlay

The [TV Control Center](/control-panels/tv-control) switch **Doorbell preview & TV wake** controls both behaviors. The automation was enabled at deployment and restores its last enabled state after a Home Assistant restart. There are no quiet hours. It does not switch HDMI inputs, send Roku commands, or power the TV off afterward.

The verified NVR visitor sensor triggers the existing HouseVoice TV power-on script when the Philips reports standby. The automation waits up to 40 seconds for the TV and PiPup, then overlays the muted Front Door Fluent camera for 30 seconds. The one popup ID lets a repeated ring refresh the same overlay.

- Philips app: [PiPup v1.0.0](https://github.com/mhoogenbosch/PiPup/releases/tag/v1.0.0); overlay permission granted. USB debugging was disabled after testing; no ongoing ADB connection is required.
- Home Assistant integration: [ha-pipup v2.0.1](https://github.com/mhoogenbosch/ha-pipup/releases/tag/v2.0.1), discovered as **Living Room Philips PiPup**. Home Assistant resolves the stream internally; the automation stores no camera URL or credential.
- PiPup's TCP 7979 is unauthenticated. Do not port-forward it. If the TV and HA are on separately filtered segments, permit HA to reach TCP 7979 and block other sources. No LAN access rule was deployed in this checkpoint.

Validation on the Philips with the external Roku: text and snapshot overlays; muted live video without Roku picture or audio interruption; automatic dismissal; standby wake onto Roku; PiPup recovery after a TV reboot; and a physical doorbell ring that woke the TV and triggered the live popup without a manual command.

Recovery: restore the local **Checkpoint - Philips TV doorbell overlay** backup, or use the scoped [automation export](../dashboards/tv-doorbell-overlay-automation.yaml) and [dashboard card export](../dashboards/tv-doorbell-overlay-card.yaml) against the existing TV controls. To stop the feature without a restore, turn off its dashboard switch. Leave the older full-screen cast automation disabled and do not change the separate Echo preview.
