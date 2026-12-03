import { DAY, boundedId, captureFrame, clamp, clipsFor, datesFor, filename, overlaps, readFootage, saveBlob } from "./security-footage.js?v=2";

const CHUNK = 30;

export class SyncReview {
  constructor(card, fmtTime) {
    this.card = card;
    this.fmtTime = fmtTime;
    this.date = card.selectedDate;
    this.position = 0;
    this.bytes = 0;
    this.tracks = [];
    this.playing = true;
  }

  async start(indexes, position, playing = true) {
    this.card.stopVideo();
    this.position = position;
    this.playing = playing;
    this.host = this.card.shadowRoot.querySelector("#sync-player");
    this.signal = new AbortController();
    this.tracks = indexes.map((index, i) => {
      const camera = this.card.cameras[index];
      const tile = document.createElement("section");
      const title = document.createElement("strong");
      title.textContent = camera.name;
      const video = document.createElement("video");
      video.tabIndex = 0;
      video.setAttribute("aria-label", `${camera.name} synchronized recording`);
      video.playsInline = true;
      video.preload = "auto";
      video.muted = i > 0;
      const status = document.createElement("small");
      status.textContent = "Looking for footage…";
      const toolbar = document.createElement("div");
      const fullscreen = Object.assign(document.createElement("button"), { textContent: "Enlarge" });
      fullscreen.onclick = () => this.card.fullscreenVideo(video);
      const snapshot = Object.assign(document.createElement("button"), { textContent: "Snapshot" });
      snapshot.onclick = async () => {
        const time = (track.active?.start ?? this.position) + video.currentTime;
        try { saveBlob(await captureFrame(video), filename(camera, this.date, time, ".png")); }
        catch (error) { status.textContent = error.message; }
      };
      const track = { camera, video, status, clips: [], snapshot, fullscreen };
      toolbar.append(fullscreen, snapshot);
      tile.append(title, video, status, toolbar);
      this.host.append(tile);
      return track;
    });
    await Promise.all(this.tracks.map(async (track) => {
      try { track.clips = await clipsFor(this.card, await datesFor(this.card, track.camera, "sub"), this.date); }
      catch { track.unavailable = true; }
    }));
    if (this.signal.signal.aborted) return;
    this.tracksReady = true;
    this.card.drawTimeline();
    this.seek(this.requested?.position ?? position, this.requested?.playing ?? playing);
    this.timer = setInterval(() => this.tick(), 150);
  }

  load(begin, controller) {
    const end = Math.min(DAY, begin + CHUNK);
    const batch = { begin, end, results: new Map() };
    batch.promise = (async () => {
      for (const track of this.tracks) {
        const pieces = overlaps(track.clips, begin, end).segments;
        const result = [];
        batch.results.set(track, result);
        for (const { clip, start, end } of pieces) {
          if (controller.signal.aborted) return batch;
          try {
            const blob = await readFootage(this.card, boundedId(clip, this.date, start, end),
              AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]));
            if (!controller.signal.aborted) {
              this.bytes += blob.size;
              result.push({ start, end, blob });
            }
          } catch {
            if (!controller.signal.aborted) track.failed = true;
          }
        }
      }
      batch.ready = true;
      return batch;
    })();
    return batch;
  }

  seek(position, playing = this.playing) {
    if (!this.tracksReady) {
      this.requested = { position, playing };
      this.position = position;
      this.playing = playing;
      this.update();
      return;
    }
    this.pending?.abort();
    this.pending = new AbortController();
    this.position = Math.floor(clamp(position, DAY - 1));
    this.playing = playing;
    this.next = null;
    this.lastTick = performance.now();
    for (const track of this.tracks) {
      this.release(track);
      track.failed = false;
      track.status.textContent = "Buffering from NVR…";
    }
    this.batch = this.load(this.position, this.pending);
    this.update();
  }

  release(track) {
    track.video.pause();
    if (track.url) {
      track.video.removeAttribute("src");
      track.video.load();
      URL.revokeObjectURL(track.url);
    }
    track.url = null;
    track.active = null;
    track.assigned = false;
  }

  stop() {
    clearInterval(this.timer);
    this.signal?.abort();
    this.pending?.abort();
    for (const track of this.tracks) this.release(track);
    this.batch = this.next = null;
    this.host?.replaceChildren();
  }

  toggle() {
    this.playing = !this.playing;
    if (this.requested && !this.tracksReady) this.requested.playing = this.playing;
    this.lastTick = performance.now();
    if (!this.playing) for (const { video } of this.tracks) video.pause();
    this.update();
  }

  tick() {
    if (!this.batch?.ready) return;
    const now = performance.now();
    const rate = this.card.playbackRate;
    const delta = Math.min(0.3, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if (!this.next && this.batch.end < DAY && this.playing) this.next = this.load(this.batch.end, this.pending);
    const positions = [];
    let preparing = false;
    for (const track of this.tracks) {
      const { video } = track;
      const segment = this.batch.results.get(track)?.find(({ start, end }) => start <= this.position && this.position < end) || null;
      if (segment !== track.active) {
        this.release(track);
        if (segment) {
          track.active = segment;
          track.url = URL.createObjectURL(segment.blob);
          video.src = track.url;
          track.assignedAt = now;
        }
      }
      track.snapshot.disabled = !segment || video.readyState < 2;
      track.fullscreen.disabled = !segment || video.readyState < 2;
      if (!segment || video.error) {
        track.status.textContent = track.unavailable ? "Recording list unavailable" : video.error || track.failed ? "Clip could not be loaded" : "No footage at this time";
        continue;
      }
      const target = this.position - segment.start;
      if (video.readyState < 2 || video.seeking) {
        track.status.textContent = "Preparing player…";
        preparing ||= now - track.assignedAt < 4500;
        if (now - track.assignedAt >= 4500) track.status.textContent = "Playback stalled";
        continue;
      }
      if (!track.assigned) {
        track.assigned = true;
        if (Math.abs(video.currentTime - target) > 0.3 && target < video.duration) {
          video.currentTime = target;
          preparing = true;
          continue;
        }
      }
      const actual = segment.start + video.currentTime;
      const error = actual - this.position;
      positions.push(actual);
      track.status.textContent = `${this.fmtTime(actual)}${video.ended ? " · Clip ended" : ""}`;
      try {
        video.playbackRate = Math.max(0.5, Math.min(16, rate * (1 - Math.max(-0.12, Math.min(0.12, error / 4)))));
      } catch { video.playbackRate = rate; }
      // Correct only within the already downloaded clip; never re-request footage for drift.
      if (Math.abs(error) > 1.25 && target < video.duration - 0.25 && now - (track.corrected || 0) > 2500) {
        video.currentTime = target;
        track.corrected = now;
      }
    }
    if (positions.length > 1 && !preparing) {
      this.drift = Math.max(...positions) - Math.min(...positions);
      this.peakDrift = Math.max(this.peakDrift || 0, this.drift);
    } else this.drift = null;
    const waitingNext = this.position >= this.batch.end;
    if (this.playing && !preparing && !waitingNext) {
      for (const { video, active } of this.tracks) {
        if (active && video.paused && !video.ended && !video.error) video.play().catch(() => {});
      }
      this.position = Math.min(this.batch.end, this.position + delta * rate);
    } else for (const { video } of this.tracks) video.pause();
    if (waitingNext && this.next?.ready) {
      this.batch = this.next;
      this.next = null;
    } else if (waitingNext && this.batch.end === DAY) {
      this.playing = false;
    }
    this.update(waitingNext && this.playing);
  }

  update(buffering = !this.batch?.ready) {
    const root = this.card.shadowRoot;
    const position = root.querySelector("#sync-position");
    if (!position) return;
    position.textContent = `${this.fmtTime(this.position)}${buffering ? " · Buffering NVR clips…" : ""}`;
    const drift = root.querySelector("#sync-drift");
    drift.textContent = `${this.drift == null ? "Drift not measurable until two cameras are ready." :
      `Estimated clock drift: ${this.drift.toFixed(2)} s · peak ${this.peakDrift.toFixed(2)} s`} · ${(this.bytes / 1048576).toFixed(1)} MiB received`;
    root.querySelector("#sync-toggle").textContent = this.playing ? "Pause" : "Play";
    this.card.markTimelinePosition(this.position, true);
    const groupStart = Math.floor(this.position / this.card.groupSize) * this.card.groupSize;
    if (this.groupStart !== groupStart) {
      this.groupStart = groupStart;
      this.card.updateSelectedGroup();
    }
  }
}
