# HouseVoice Disaster Recovery Runbook

## Purpose and Recovery Status

This is the central disaster recovery runbook for the HouseVoice Raspberry Pi
management host and its encrypted Restic backup repository.

Current implementation checkpoint:
`cb80b3b` (`Monitor HouseVoice Pi backups in Home Assistant`).

### Tested

- Encrypted full and incremental Pi backups.
- Repository initialization and `restic check`.
- Append-only protection: a Pi-side delete received HTTP `403`, and the target
  snapshot remained in the repository.
- Selective restore of
  `/home/pi/.config/systemd/user/housevoice-adb-recovery.service` and
  `/home/pi/.android/adbkey.pub`, including byte content and metadata.
- Receiver update/restart persistence with all snapshots retained.
- Home Assistant monitoring entities and the healthy path of the alert
  automation.
- Pi ADB, Wyoming, and CDP connectivity to all three HouseVoice displays.

### Not Yet Tested

- A complete bare-metal restore onto a replacement microSD card.
- A complete restore onto replacement Raspberry Pi hardware.
- A complete Home Assistant host loss and receiver/repository rebuild.
- Simultaneous loss of the Pi and Home Assistant host.
- Recovery solely from an independently stored credential/repository package.
- A scheduled weekly retention run and scheduled monthly
  `restic check --read-data` run. Their configuration is installed, but the
  first scheduled executions have not yet been observed.
- The failure path of the Home Assistant alert automation. Its healthy
  execution and notification-dismiss path were tested.

## Backup Architecture

The always-on HouseVoice Pi at `192.168.50.20` sends client-side encrypted
Restic snapshots directly to the Dell Home Assistant host at `192.168.50.10`.
No plaintext backup archive or temporary full-image file is created on the Pi.

```text
HouseVoice Pi
  Restic encryption
  client certificate
        |
        | TLS 1.2/1.3 + mutual TLS, TCP 8443
        v
HouseVoice Restic Receiver app
  NGINX mTLS boundary
  append-only rest-server
        |
        v
/share/housevoice-pi-backups/repository
```

The Pi can append snapshots and read repository data, but it cannot delete or
prune existing snapshots. Retention and integrity maintenance run locally
inside the receiver.

The backup covers:

- `/home/pi`, including HouseVoice services, browser state, SSH material, ADB
  keys, and the Pi-side backup client files.
- Readable `/etc` configuration.
- `/boot/firmware`.
- Generated package, service, mount, block-device, network, OS, and crontab
  manifests under
  `/home/pi/.local/state/housevoice-backup/manifests`.

Unreadable root-only files, password databases, private host keys, sudoers,
private system TLS files, NetworkManager secrets, caches, browser caches,
trash, and volatile X session logs are excluded.

## Receiver Configuration

- Name: `HouseVoice Restic Receiver`
- Supervisor slug: `43045035_housevoice_rest_server`
- Installed implementation version: `1.0.5`
- Source: `/homeassistant/housevoice-rest-server/`
- Startup: automatic service app
- Host access: writable `/share` mapping only
- Privileged mode: not used
- Supervisor API, Docker socket, host devices, shell, SFTP, and Samba: not
  exposed
- Restic endpoint: `https://192.168.50.10:8443/repo/`
- Health endpoint: `https://192.168.50.10:8444/health`
- Status endpoint: `https://192.168.50.10:8444/status.json`
- TLS protocols: TLS 1.2 and TLS 1.3
- Restic receiver: loopback-only behind NGINX, with append-only mode enabled

Port `8443` requires the HouseVoice client certificate. Port `8444` exposes
only the server certificate, health response, and non-sensitive repository
status to approved local networks.

## Repository and Storage Policy

- Repository root:
  `/share/housevoice-pi-backups/repository`
- Repository identifier at implementation time: `c6208e4284`
- Maximum repository size: 30 GiB
- Minimum required Home Assistant free space: 100 GiB
- Backup behavior at either limit: new backups are blocked
- Status refresh interval: five minutes

The repository is part of the Home Assistant host's local storage. This is
adequate for Pi-only failure, but it is not independent protection from Home
Assistant disk or host loss.

## Backup Timer and Service

Tracked deployment files:

- `infra/housevoice-pi/housevoice-backup`
- `infra/housevoice-pi/housevoice-backup.excludes`
- `infra/housevoice-pi/housevoice-backup.service`
- `infra/housevoice-pi/housevoice-backup.timer`

Live Pi locations:

- Script: `/home/pi/.local/bin/housevoice-backup`
- Service:
  `/home/pi/.config/systemd/user/housevoice-backup.service`
- Timer:
  `/home/pi/.config/systemd/user/housevoice-backup.timer`
- Private client directory: `/home/pi/.config/housevoice-backup/`
- Status:
  `/home/pi/.local/state/housevoice-backup/status.json`

Timer policy:

- Schedule: daily at `03:00:00` America/New_York
- `Persistent=true`: a missed run executes after the Pi user manager returns
- Accuracy: one minute
- Service timeout: six hours
- CPU priority: nice level 15
- I/O scheduling: idle
- Overlapping runs: blocked with a file lock

The graphical kiosk session logs in as `pi`, which starts the user systemd
manager. User lingering remains disabled.

## Retention and Verification Policy

Receiver-local maintenance runs:

- Sunday at 04:00:
  - Preserve every snapshot from the most recent six months.
  - Preserve at least 14 daily recovery points.
  - Preserve at least 8 weekly recovery points.
  - Preserve at least 6 monthly recovery points.
  - Prune only from the trusted receiver side.
  - Run `restic check`.
- First day of each month at 05:00:
  - Run `restic check --read-data`.

Markers in receiver-private app data prevent the same weekly or monthly
maintenance task from running more than once per period.

## Encryption and mTLS Requirements

- Restic encrypts data and metadata on the Pi before transmission.
- Repository decryption requires the Restic repository passphrase.
- TCP `8443` requires a client certificate signed by the dedicated HouseVoice
  client CA.
- The Pi pins the receiver's self-signed server certificate.
- Private keys and the repository passphrase must remain mode `0600` inside a
  mode `0700` directory.
- Never place a private key, passphrase, password, token, or unredacted secret
  in Git, issue trackers, chat, screenshots, or command output.
- Public certificates may be stored with the recovery package, but their
  fingerprints must be verified against a separately recorded trusted value
  before use.

Sensitive Pi-side file roles:

- `client.key`: client private key.
- `client.crt`: client certificate.
- `client.pem`: combined client identity used by Restic.
- `client-ca.crt`: public client trust chain reference.
- `server-ca.crt`: pinned receiver certificate.
- `repository-passphrase`: Restic decryption secret.

The exact contents and secret values are deliberately not documented here.

## Home Assistant Monitoring and Alerting

REST monitoring reads the non-sensitive receiver status endpoint every five
minutes.

- `sensor.housevoice_pi_backup`
  - State: most recent repository snapshot timestamp.
  - Attributes: snapshot count, repository bytes, repository limit, available
    bytes, free-space floor, backup permission, integrity status, integrity
    timestamp, and status-update timestamp.
- `binary_sensor.housevoice_pi_backup_problem`
  - `on` when the receiver blocks backups or reports failed integrity.
  - `off` during normal operation.
- `automation.housevoice_pi_backup_alert`
  - Evaluates every 15 minutes and whenever either monitoring entity changes.
  - Creates or replaces persistent notification
    `housevoice_pi_backup_problem` when monitoring is unavailable, storage is
    blocked, integrity fails, or the newest snapshot is more than 36 hours old.
  - Dismisses that notification after recovery.

## Routine and Manual Backup Commands

Run these as user `pi`. They do not require sudo.

```bash
systemctl --user status housevoice-backup.timer
systemctl --user list-timers housevoice-backup.timer --all
systemctl --user start housevoice-backup.service
systemctl --user status housevoice-backup.service
cat ~/.local/state/housevoice-backup/status.json
```

The manual `systemctl start` command runs the same guarded service used by the
timer. Do not launch a second direct Restic process while the service is
running.

Inspect the receiver without credentials:

```bash
curl \
  --fail \
  --silent \
  --show-error \
  --cacert "$HOME/.config/housevoice-backup/server-ca.crt" \
  https://192.168.50.10:8444/health

curl \
  --fail \
  --silent \
  --show-error \
  --cacert "$HOME/.config/housevoice-backup/server-ca.crt" \
  https://192.168.50.10:8444/status.json
```

## Manual Integrity Verification

Set the normal Pi-side Restic environment without printing any secret:

```bash
export RESTIC_REPOSITORY="rest:https://192.168.50.10:8443/repo/"
export RESTIC_PASSWORD_FILE="$HOME/.config/housevoice-backup/repository-passphrase"
export RESTIC_CACERT="$HOME/.config/housevoice-backup/server-ca.crt"
export RESTIC_TLS_CLIENT_CERT="$HOME/.config/housevoice-backup/client.pem"
export RESTIC_CACHE_DIR="$HOME/.cache/restic"
RESTIC="$HOME/.local/bin/restic"
```

Read-only checks:

```bash
"$RESTIC" snapshots --host housevoice --tag housevoice-pi
"$RESTIC" check
"$RESTIC" check --read-data
```

`check --read-data` reads every repository data pack and may take much longer.
Use it during a maintenance window. Do not run Pi-side `forget`, `prune`, or
repository repair commands. Retention and destructive repository maintenance
belong only to the trusted receiver.

## Tested Representative Restore

The following selective restore pattern was tested successfully:

```bash
restore_dir="$(mktemp -d)"
"$RESTIC" restore latest \
  --host housevoice \
  --tag housevoice-pi \
  --include "/home/pi/.config/systemd/user/housevoice-adb-recovery.service" \
  --include "/home/pi/.android/adbkey.pub" \
  --target "$restore_dir"
```

Before deleting the temporary directory, compare restored files with the live
files and verify ownership, mode, size, and modification time. This test proves
representative file recovery; it does not prove a bootable bare-metal restore.

## Complete Pi Recovery Procedure

This procedure is documented but has not yet been tested end to end.

1. Preserve the failed Pi and microSD card. Do not reformat either device until
   recovery is complete and validated.
2. Prepare trusted Debian arm64 installation media and verify its published
   checksum.
3. Install Debian on recovery media and create user `pi` with the expected home
   directory and graphical kiosk login.
4. Restore the Pi network reservation at `192.168.50.20`. Keep the recovery Pi
   isolated or on a temporary address until the production Pi is confirmed
   offline.
5. Retrieve the independent HouseVoice recovery package using the secure
   procedure below.
6. Restore the backup client directory with mode `0700` and all private keys,
   combined identities, and passphrase files with mode `0600`.
7. Install Restic from Debian's signed arm64 package by extracting it under
   `/home/pi/.local/opt/restic`; recreate
   `/home/pi/.local/bin/restic`.
8. Set the Restic environment variables without displaying their values.
9. Verify the pinned server certificate and run `restic snapshots`.
10. Restore the latest `housevoice-pi` snapshot into a staging directory, not
    directly over the running root filesystem.
11. Review the restored package, mount, block-device, network, OS, service, and
    crontab manifests.
12. Reinstall required Debian packages from `packages.tsv`.
13. Restore `/home/pi` with its recorded ownership, modes, and timestamps.
14. Review and restore applicable readable `/etc` files. Do not blindly replace
    hardware-specific, identity, network, bootloader, or password files.
15. Review and restore applicable `/boot/firmware` files for the target
    hardware.
16. Restore credential-free HouseVoice deployment files from Git checkpoint
    `cb80b3b` if the snapshot copy is absent or older.
17. Run `systemctl --user daemon-reload`, then enable the ADB recovery,
    monitoring, and backup timer units.
18. Reboot and verify the kiosk session, SSH, ADB server, all three ADB
    transports, Wyoming endpoints, loopback CDP listeners, expected dashboard
    targets, and the OpenCode tunnel.
19. Run a manual backup and confirm a new incremental snapshot, healthy receiver
    status, Home Assistant monitoring, and no alert.
20. Keep the failed media unchanged until at least one additional clean backup
    and restore verification have completed.

## Replacement microSD Recovery Procedure

This procedure is documented but has not yet been tested.

1. Label and preserve the original card; never overwrite it during recovery.
2. Use a replacement card of equal or greater capacity from a reputable source.
3. Verify and write the trusted Debian arm64 image to the replacement card.
4. Boot in isolated networking or with a temporary address to prevent an IP,
   SSH host-key, ADB, or CDP-manager collision.
5. Follow the complete Pi recovery procedure above.
6. Do not connect the restored ADB manager to the three displays while another
   HouseVoice ADB manager is active.
7. After acceptance checks pass, shut down cleanly, move the card into the
   production role, and restore the `192.168.50.20` reservation.
8. Retain the original card offline until the replacement has completed a clean
   backup and representative restore.

## Replacement Pi Recovery Procedure

This procedure is documented but has not yet been tested.

1. Use compatible arm64 Raspberry Pi hardware and a supported power supply.
2. Record the replacement Ethernet MAC address and update the router reservation
   for `192.168.50.20`.
3. Keep the original Pi powered off and retain its card unchanged.
4. Use the replacement-microSD procedure and the complete Pi recovery
   procedure.
5. Review hardware-specific `/boot/firmware`, display, USB, and network settings
   rather than copying them blindly.
6. Verify stable Ethernet, time synchronization, kiosk display behavior, SSH,
   ADB, Wyoming, CDP, and OpenCode tunnel operation.
7. Run a new backup and representative restore before declaring the replacement
   authoritative.

## Simultaneous Pi and Home Assistant Loss

This scenario is not currently recoverable from an independent copy alone.
The active repository and receiver-private data are on Home Assistant, while
the active Pi backup identity is on the Pi. The repository contains copies of
Pi credentials, but those copies cannot bootstrap access when both systems are
lost.

Consequences include:

- Loss of the only active Restic repository if the Home Assistant disk is lost.
- Circular dependency if the only client certificate and passphrase copies are
  on the Pi or inside the encrypted repository.
- Loss of receiver-private server key, status markers, and repository
  passphrase if app data is not independently protected.
- Loss of the Home Assistant-side SSH identity and OpenCode tunnel material.
- Potential need to re-pair all three displays if the authoritative ADB key is
  unavailable.

Do not claim simultaneous-loss recovery until the independent materials below
exist and a recovery exercise has used them successfully.

## Required Independent Recovery Materials

Store these in an encrypted, access-controlled location independent of both the
Pi and Home Assistant:

1. A current independent copy of the Restic repository or a replicated
   repository target.
2. The repository passphrase.
3. The Pi client certificate and private key, including the combined client
   identity used by Restic.
4. The pinned receiver certificate and separately recorded trusted
   fingerprint.
5. A protected Home Assistant backup containing the receiver app's private data,
   or an equivalent export of the receiver server identity and repository
   metadata.
6. The authoritative ADB key pair.
7. The Home Assistant/OpenCode SSH key needed to administer the Pi, or a
   documented secure replacement procedure.
8. A clone or archive of the Git repository containing checkpoint `cb80b3b`.
9. The router reservation, network assignments, display addresses, and recovery
   instructions.
10. Verified Debian arm64 installation media or its exact version and checksum.

Use at least two encrypted copies in separate physical failure domains when
independent storage is introduced.

## Secure Certificate and Key Recovery

1. Retrieve the encrypted recovery package only on a trusted, patched system.
2. Verify the package checksum or authenticated-encryption signature before
   opening it.
3. Disconnect unneeded screen sharing, command logging, shell tracing, and
   clipboard synchronization.
4. Create `/home/pi/.config/housevoice-backup` with mode `0700`.
5. Copy public certificates and private material without printing file
   contents. Set every private key, combined identity, and passphrase file to
   mode `0600`.
6. Verify public certificate fingerprints against a separately stored trusted
   record. Do not trust a certificate obtained only from the system being
   recovered.
7. Test receiver health and mTLS authentication, then run only
   `restic snapshots` before attempting a restore.
8. Remove temporary decrypted copies securely and lock the independent recovery
   package again.
9. If any private key or passphrase may have been exposed, stop and rotate the
   affected credential. Client certificate rotation requires matching receiver
   trust configuration; repository passphrase changes require a controlled
   Restic key migration. Do not improvise either process during an emergency.

Never email the recovery package, place it in Git, paste it into chat, or store
it unencrypted on general-purpose cloud storage.

## Future Independent Storage Integration

External/family recovery storage remains intentionally on hold. When approved,
the preferred design is:

1. Add a second encrypted Restic repository or receiver in a separate physical
   failure domain.
2. Keep encryption client-side and use a distinct, minimally privileged mTLS
   identity for the second target.
3. Replicate snapshots without granting the Pi deletion rights.
4. Keep repository credentials separate from Home Assistant backups and from
   the media holding repository data.
5. Enforce capacity and minimum-free-space safeguards at the second target.
6. Monitor freshness and integrity independently from Home Assistant.
7. Test recovery with Home Assistant and the production Pi unavailable.
8. Document rotation, loss, and revocation procedures before production use.

Do not consider copying only the repository sufficient. The independent
credential package and tested reconstruction instructions are equally required.

## Planned Non-Destructive Spare-microSD Restore Test

**Status: prepared only; do not execute without a separately approved
maintenance window.**

Objective: prove that a fresh card can restore HouseVoice without modifying the
production card, production repository, or authoritative Pi configuration.

Preparation:

1. Obtain and label a reputable spare microSD card of equal or greater capacity.
2. Record its serial number and verify it is not the production card.
3. Prefer a spare compatible Pi. If the production Pi must be used, shut it down
   cleanly, physically remove and protect the production card, and accept a
   planned HouseVoice outage.
4. Use an isolated network or temporary IP. Ensure the production Pi and Mac
   rollback manager cannot manage the displays concurrently.
5. Capture the current receiver status, latest snapshot ID, timer state, and
   three-display ADB/Wyoming/CDP baseline.

Test execution:

1. Verify and image Debian arm64 onto the spare card.
2. Boot the test system without the production IP.
3. Restore only a temporary copy of the independent recovery package.
4. Verify certificate fingerprints and list snapshots.
5. Restore the latest snapshot to staging.
6. Reinstall packages and restore reviewed files according to this runbook.
7. Verify systemd units, kiosk startup, SSH, and local loopback listeners before
   allowing display access.
8. With the production manager confirmed offline, validate all three ADB,
   Wyoming, and CDP paths.
9. Run a manual backup only if the test has an explicitly approved unique host
   tag; otherwise keep the repository read-only for this exercise.
10. Perform a representative restore from the test system.

Acceptance criteria:

- The spare card boots without modifying the production card.
- Repository authentication works using independently recovered material.
- The latest snapshot restores with expected file content and metadata.
- HouseVoice services start and all three display paths pass.
- No duplicate ADB/CDP manager or IP conflict occurs.
- Production returns to its original card and baseline health after the test.
- Any test snapshot is identified and retained according to normal policy; no
  client-side deletion is attempted.

Closeout:

1. Shut down the test system cleanly.
2. Remove temporary decrypted credentials.
3. Return the production Pi/card to service if it was used.
4. Re-run the baseline health checks and confirm the next scheduled backup.
5. Record results, deviations, and evidence in this runbook before marking the
   procedure tested.
