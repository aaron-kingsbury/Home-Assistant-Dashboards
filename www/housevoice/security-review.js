import { boundedId, captureFrame, clamp, clipsAt, clipsFor, DAY, datesFor, dstRanges, filename, inspectMp4, moveDate, overlaps, readFootage, saveBlob, wallInput, wallSeconds } from "./security-footage.js?v=2";
import { SyncReview } from "./security-sync.js?v=2";
import { showDoorbellPreview } from "./security-doorbell.js?v=2";

const ZOOM = [[DAY, "24 hours"], [21600, "6 hours"], [3600, "1 hour"], [900, "15 minutes"]];
const COLORS = { Person: "#ffc260", Vehicle: "#53baff", Animal: "#c7a1ff", Motion: "#a7b2c0", Doorbell: "#ff676e" };
const eventName = (name) => ({ person: "Person", vehicle: "Vehicle", animal: "Animal", dog_cat: "Animal", motion: "Motion", doorbell: "Doorbell", visitor: "Doorbell" }[name.toLowerCase().replaceAll(" ", "_")]);
const SHORTCUTS = [["Space", "Play/pause"], ["← / →", "−10s / +10s"], ["Shift + →", "+30s"], ["↑ / ↓", "Faster / slower"], ["F", "Fullscreen"], ["M", "Mute"], ["S", "Snapshot"], ["Home / End", "Clip start / end"], ["Esc", "Close / exit fullscreen"]];

export const REVIEW_STYLES = `
  .review-tools,.timeline-tools,.timeline-filters,.sync-tools,.export-tools{display:flex;gap:7px;flex-wrap:wrap;align-items:center;margin:8px 0}
  .review-tools select,.timeline-tools select,.sync-tools select{width:auto}
  .review-tools details,.timeline-filters,.timeline-note,#sync-drift,.retention{font-size:13px;color:var(--muted)}
  .review-tools summary,.timeline-wrap summary{cursor:pointer}
  .review-tools button,.timeline-tools button,.sync-tools button{min-height:36px;padding:6px 9px}
  kbd{color:var(--text);font-family:inherit;font-weight:700}
  .timeline{touch-action:pan-y;height:72px;isolation:isolate}
  .timeline .coverage{top:29px;height:30px;min-width:0;pointer-events:none}
  .timeline-marker{position:absolute;z-index:2;min-width:7px;min-height:0;height:8px;border:0;border-radius:2px;padding:0}
  .timeline-marker::after{content:"";position:absolute;inset:-3px -3px}
  .timeline-marker:focus-visible{outline:2px solid white;z-index:4}
  .timeline-filters input{accent-color:currentColor}
  .timeline-note{margin-top:7px}
  #timeline-preview{min-height:1.3em;margin-top:6px;color:var(--gold);font-size:12px;display:block}
  .timeline-dst{position:absolute;inset-block:0;background:repeating-linear-gradient(135deg,#ffffff55 0 2px,transparent 2px 7px);pointer-events:none}
  .sync-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .sync-grid section{display:grid;min-width:0;gap:6px}
  .sync-grid video{width:100%;aspect-ratio:16/9;height:auto;background:#02070b;border-radius:8px}
  .sync-grid small{color:var(--muted);min-height:1.5em}
  .sync-grid button{padding:7px;margin:2px}
  .review-dialog{width:min(94vw,690px);max-height:90dvh;padding:16px;border:1px solid #34516a;border-radius:14px;background:#0b1d2c;color:#eef7ff;overflow:auto}
  .review-dialog::backdrop{background:#0009}
  .export-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:8px}
  .export-fields label{display:grid;gap:5px}
  .export-results{max-height:36vh;overflow:auto;padding-left:18px}
  .export-results li{margin:5px 0}
  .retention{margin-top:9px}
  @media(max-width:440px){.sync-grid{grid-template-columns:1fr}.timeline-tools{gap:4px}}
  [hidden]{display:none!important}
`;

export function reviewMethods(esc, fmtTime, fmtDuration) {
  return {
    initReview() {
      this.zoom = DAY;
      this.windowStart = 0;
      this.markerFilters = new Set(Object.keys(COLORS));
      this.syncCount = 1;
      this.mediaGeneration = 0;
      this.dayGeneration = 0;
      this.markerEpoch = 0;
      this.playMuted = false;
      this.browsePending = new Map();
    },

    clearReview() {
      this.markerEpoch++;
      this.dayGeneration++;
      this.sync?.stop();
      this.sync = null;
      this.exportDialog?.close();
      this.shadowRoot?.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
    },

    reviewTools() {
      return `<div class="review-tools">
        <label>Layout <select id="review-layout">
          <option value="1">Single camera</option>
          ${[2, 4].filter((n) => this.cameras.length >= n).map((n) => `<option value="${n}" ${this.syncCount === n ? "selected" : ""}>${n} synchronized cameras</option>`).join("")}
        </select></label>
        <button id="export-open">Export footage</button>
        <details><summary>Keyboard shortcuts</summary>
          <p>Focus the player (click its video or Tab to it).</p>
          ${SHORTCUTS.map(([key, action]) => `<div><kbd>${esc(key)}</kbd> · ${action}</div>`).join("")}
        </details>
      </div>
      <div id="sync-controls" hidden>
        <div id="sync-choices" class="sync-tools"></div><div class="sync-tools">
          <button data-sync-skip="-10">−10s</button><button id="sync-toggle">Play</button>
          <button data-sync-skip="10">+10s</button><button data-sync-skip="30">+30s</button>
          <label>Speed <select id="sync-speed">${this.rateOptions()}</select></label>
          <strong id="sync-position"></strong>
        </div>
        <div id="sync-player" class="sync-grid"></div><p id="sync-drift" aria-live="off"></p>
        <p class="timeline-note">Streams use short browser buffers. Other Reolink playback sessions may compete for the NVR.</p>
      </div>`;
    },

    rateOptions() {
      return this.playbackRates.map((rate) => `<option value="${rate}" ${rate === this.playbackRate ? "selected" : ""}>${rate}×</option>`).join("");
    },

    timelineTemplate() {
      return `<div class="timeline-tools">
        <button id="timeline-back" aria-label="Earlier window">‹ Earlier</button>
        <label>Zoom <select id="timeline-zoom">${ZOOM.map(([value, label]) => `<option value="${value}" ${value === this.zoom ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <button id="timeline-next" aria-label="Later window">Later ›</button>
        <button id="timeline-center">Center on playback</button>
      </div>
      <div class="timeline" id="timeline" tabindex="0" aria-label="Recording timeline"></div>
      <div class="ticks" id="timeline-ticks"></div><output id="timeline-preview"></output>
      <details id="timeline-events" ${this.markersOpen ? "open" : ""}>
        <summary>Detection markers</summary><div class="timeline-filters">
          ${Object.entries(COLORS).map(([name, color]) => `<label style="color:${color}"><input type="checkbox" data-marker="${name}" ${this.markerFilters.has(name) ? "checked" : ""}>${name}</label>`).join("")}
        </div><div id="marker-status" class="timeline-note">Ranges show recordings containing detections, not exact detection times.</div>
      </details><div id="timeline-zone" class="timeline-note"></div>`;
    },

    reviewPosition() {
      const clip = this.recordings[this.selectedClip];
      return this.sync?.position ?? (clip ? clip.start + this.currentPosition : null);
    },

    dayTransitions(date = this.selectedDate) {
      const zone = this._hass?.config?.time_zone || "UTC";
      const key = `${zone}:${date}`;
      if (this.dayTransitionKey !== key) {
        this.dayTransitionKey = key;
        this.dayTransitionRanges = dstRanges(date, zone);
      }
      return this.dayTransitionRanges;
    },

    drawTimeline() {
      const root = this.shadowRoot;
      const node = root.querySelector("#timeline");
      if (!node) return;
      const left = this.windowStart;
      const right = left + this.zoom;
      const rect = (a, b) => {
        if (b <= left || a >= right) return "";
        const start = clamp(a - left, this.zoom);
        return `left:${100 * start / this.zoom}%;width:${100 * (clamp(b - left, this.zoom) - start) / this.zoom}%`;
      };
      const future = this.selectedDate === this.today() ? this.currentDaySeconds() : this.selectedDate > this.today() ? 0 : DAY;
      const tracks = this.sync?.tracks || [];
      const clips = tracks.length ? tracks.flatMap(({ clips }) => clips) : this.recordings;
      const coverage = [];
      for (const clip of [...clips].sort((a, b) => a.start - b.start)) {
        if (coverage.length && clip.start <= coverage.at(-1).end) coverage.at(-1).end = Math.max(coverage.at(-1).end, clip.end);
        else coverage.push({ start: clip.start, end: clip.end });
      }
      const span = (kind, a, b) => {
        const style = rect(a, b);
        return style ? `<i class="${kind}" style="${style}"></i>` : "";
      };
      const markers = this.markersOpen && this.markerDataKey === this.markersKey() ? this.markers || [] : [];
      node.innerHTML = `${span("timeline-future", future, DAY)}
        ${coverage.map(({ start, end }) => span("coverage", start, end)).join("")}
        ${this.dayTransitions().map(({ start, end }) => span("timeline-dst", start, end)).join("")}
        ${markers.map(({ type, start, end }, index) => {
          const style = rect(start, end);
          if (!style || !this.markerFilters.has(type)) return "";
          const y = Object.keys(COLORS).indexOf(type);
          const label = `${type} · ${this.cameras[this.selectedCamera]?.name} · ${fmtTime(start)}–${fmtTime(end)} (recording range)`;
          return `<button class="timeline-marker" data-detection="${index}" style="${style};background:${COLORS[type]};top:${2 + y * 6}px;height:5px" title="${esc(label)}" aria-label="${esc(label)}"></button>`;
        }).join("")}<i id="timeline-position" class="timeline-position" hidden></i>`;
      root.querySelector("#timeline-ticks").innerHTML = [0, 1, 2, 3, 4].map((i) => `<span>${wallInput((left + this.zoom * i / 4) % DAY).slice(0, 5)}</span>`).join("");
      root.querySelector("#timeline-back").disabled = !left;
      root.querySelector("#timeline-next").disabled = right >= DAY;
      const transitions = this.dayTransitions();
      root.querySelector("#timeline-zone").textContent = `${this._hass?.config?.time_zone || "UTC"} · Blue: footage · Dark: gaps · Shaded: future${
        transitions.length ? ` · Hatched: ${transitions.map(({ kind, start, end }) => `${wallInput(start)}–${wallInput(end)} ${kind} local time`).join(", ")}` : ""
      }`;
      this.markTimelinePosition(this.reviewPosition());
    },

    markTimelinePosition(second) {
      const line = this.shadowRoot.querySelector("#timeline-position");
      if (!line) return;
      line.hidden = second == null || second < this.windowStart || second > this.windowStart + this.zoom;
      if (!line.hidden) line.style.left = `${100 * (second - this.windowStart) / this.zoom}%`;
    },

    setTimelineWindow(center) {
      this.windowStart = Math.round(clamp(center - this.zoom / 2, DAY - this.zoom));
      this.drawTimeline();
    },

    jumpTimeline(second) {
      second = clamp(second, DAY - 1);
      if (this.dayTransitions().some(({ start, end }) => start <= second && second < end)) {
        this.shadowRoot.querySelector("#timeline-preview").textContent = "The NVR cannot identify this missing or repeated clock time unambiguously.";
        return;
      }
      if (this.sync) return this.sync.seek(second);
      const index = clipsAt(this.recordings, second);
      if (index >= 0) this.seekClipPosition(index, second - this.recordings[index].start, true);
      else {
        this.message = `No recording covers ${fmtTime(second)}.`;
        this.renderPlayerMessage();
      }
    },

    markersKey() {
      return `${this.cameras[this.selectedCamera]?.media}:${this.selectedDate}:${this.resolution}`;
    },

    async loadMarkers() {
      if (!this.markersOpen || this.loading) return;
      const status = this.shadowRoot.querySelector("#marker-status");
      if (!status) return;
      const key = this.markersKey();
      const epoch = ++this.markerEpoch;
      if (this.markerDataKey === key) {
        this.drawTimeline();
        status.textContent = `${this.markers.length} detection ranges. Times are recording bounds, not exact detections.`;
        return;
      }
      status.textContent = "Reading NVR detection tags…";
      const rows = [];
      let failed = 0;
      const folders = this.eventFolders || [];
      for (const folder of folders) {
        const type = eventName(folder.title);
        if (!type) continue;
        try {
          const items = (await this.browse(this.mediaId(folder))).children || [];
          if (epoch !== this.markerEpoch || !this.isConnected || key !== this.markersKey()) return;
          for (const item of items) if (item.can_play) {
            const clip = this.toClip(item);
            if (clip.duration > 0) rows.push({ type, start: clip.start, end: Math.min(DAY, clip.end), clipStart: clip.start });
          }
        } catch { failed++; }
      }
      if (epoch !== this.markerEpoch || !this.isConnected || key !== this.markersKey()) return;
      rows.sort((a, b) => a.type.localeCompare(b.type) || a.start - b.start);
      const merged = [];
      for (const row of rows) {
        const last = merged.at(-1);
        if (last?.type === row.type && last.end > row.start) last.end = Math.max(last.end, row.end);
        else merged.push(row);
      }
      this.markers = merged;
      this.markerDataKey = failed ? null : key;
      if (failed && merged.length) this.markerDataKey = key;
      this.drawTimeline();
      status.textContent = `${merged.length} detection ranges, not exact detection times.${failed ? " Some tags could not load; refresh to retry." : ""}`;
    },

    bindReview() {
      const root = this.shadowRoot;
      const timeline = root.querySelector("#timeline");
      if (!timeline) return;
      const find = (id) => root.querySelector(`#${id}`);
      const preview = find("timeline-preview");
      const midpoint = () => this.windowStart + this.zoom / 2;
      find("timeline-zoom").onchange = ({ target }) => {
        const center = this.reviewPosition() ?? midpoint();
        this.zoom = Number(target.value);
        this.setTimelineWindow(center);
      };
      find("timeline-back").onclick = () => this.setTimelineWindow(midpoint() - this.zoom * 0.75);
      find("timeline-next").onclick = () => this.setTimelineWindow(midpoint() + this.zoom * 0.75);
      find("timeline-center").onclick = () => this.setTimelineWindow(this.reviewPosition() ?? midpoint());
      const timeAt = (x) => Math.min(DAY - 1, Math.floor(this.windowStart + this.zoom * clamp((x - timeline.getBoundingClientRect().left) / timeline.clientWidth, 1)));
      let drag;
      timeline.onpointerdown = (e) => {
        if (e.button || e.target.closest("button")) return;
        drag = { x: e.clientX, start: this.windowStart, id: e.pointerId };
        timeline.setPointerCapture(e.pointerId);
      };
      timeline.onpointermove = (e) => {
        if (drag && Math.abs(drag.x - e.clientX) > 7 && this.zoom < DAY) {
          drag.moved = true;
          this.windowStart = Math.round(clamp(drag.start + (drag.x - e.clientX) / timeline.clientWidth * this.zoom, DAY - this.zoom));
          this.drawTimeline();
        }
        preview.textContent = fmtTime(timeAt(e.clientX));
      };
      timeline.onpointerup = (e) => {
        if (!drag) return;
        const seek = !drag.moved;
        drag = null;
        preview.textContent = fmtTime(timeAt(e.clientX));
        if (seek) this.jumpTimeline(timeAt(e.clientX));
      };
      timeline.onpointercancel = () => { drag = null; };
      timeline.onclick = (e) => {
        const marker = e.target.closest("[data-detection]");
        if (marker) {
          preview.textContent = marker.title;
          this.jumpTimeline(this.markers[Number(marker.dataset.detection)].clipStart);
        }
      };
      timeline.onkeydown = (e) => {
        if (e.target !== timeline || !["ArrowLeft", "ArrowRight", "Enter"].includes(e.key)) return;
        e.preventDefault();
        if (e.key === "Enter") this.jumpTimeline(Math.floor(midpoint()));
        else this.setTimelineWindow(midpoint() + (e.key === "ArrowLeft" ? -1 : 1) * this.zoom / 4);
      };
      find("timeline-events").ontoggle = ({ target }) => {
        this.markersOpen = target.open;
        this.drawTimeline();
        if (target.open) this.loadMarkers();
        else this.markerEpoch++;
      };
      root.querySelectorAll("[data-marker]").forEach((box) => {
        box.onchange = () => { this.markerFilters[box.checked ? "add" : "delete"](box.dataset.marker); this.drawTimeline(); };
      });
      find("export-open").onclick = () => this.openExport();
      find("review-layout").onchange = ({ target }) => {
        const position = this.reviewPosition();
        this.syncCount = Number(target.value);
        this.configureSync(position);
      };
      find("sync-toggle").onclick = () => this.sync?.toggle();
      find("sync-speed").onchange = ({ target }) => { this.playbackRate = Number(target.value); };
      root.querySelectorAll("[data-sync-skip]").forEach((button) => {
        button.onclick = () => this.jumpTimeline((this.sync?.position ?? 0) + Number(button.dataset.syncSkip));
      });
      this.drawTimeline();
      if (this.markersOpen) this.loadMarkers();
      if (this.syncCount > 1 && !this.loading) this.configureSync(this.syncResume);
    },

    configureSync(position) {
      const root = this.shadowRoot;
      const block = root.querySelector("#sync-controls");
      if (!block) return;
      const player = root.querySelector("#player");
      this.sync?.stop();
      this.sync = null;
      block.hidden = this.syncCount < 2;
      player.hidden = !block.hidden;
      root.querySelector("#resolution-select").disabled = !block.hidden;
      if (block.hidden) {
        this.renderPlayer();
        this.drawTimeline();
        if (position != null) this.jumpTimeline(position);
        return;
      }
      this.stopVideo();
      this.deepLinkOpened = true;
      this.syncResume = position;
      const choices = root.querySelector("#sync-choices");
      const indices = [this.selectedCamera, ...this.cameras.map((_, i) => i).filter((i) => i !== this.selectedCamera)];
      choices.innerHTML = indices.slice(0, this.syncCount).map((index, i) =>
        `<label>Camera ${i + 1} <select aria-label="Synchronized camera ${i + 1}">${indices.map((option) =>
          `<option value="${option}" ${option === index ? "selected" : ""}>${esc(this.cameras[option].name)}</option>`).join("")}</select></label>`).join("");
      const start = (second, playing = true) => {
        const selection = [...choices.querySelectorAll("select")].map((select) => Number(select.value));
        if (new Set(selection).size !== selection.length) {
          root.querySelector("#sync-drift").textContent = "Choose different cameras for each tile.";
          return;
        }
        this.sync?.stop();
        this.sync = new SyncReview(this, fmtTime);
        this.sync.start(selection, second, playing);
      };
      choices.onchange = () => start(this.sync?.position ?? position ?? 0, this.sync?.playing);
      const now = this.selectedDate === this.today() ? this.currentDaySeconds() : DAY;
      const first = this.recordings.find(({ start }) => start < now);
      const requested = this.deepLinkTime();
      start(position ?? (requested != null ? requested : first?.start ?? 0));
    },

    fullscreenVideo(video) {
      if (!video) return;
      if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
      if (video.webkitSupportsFullscreen && !document.fullscreenEnabled) return video.webkitEnterFullscreen();
      const shell = video.closest(".video-shell");
      return (shell || video).requestFullscreen?.().catch(() => {
        this.message = "Fullscreen is not available in this browser.";
        this.renderPlayerMessage();
      });
    },

    async snapshotPlayback(video) {
      const clip = this.recordings[this.selectedClip];
      const camera = this.cameras[this.selectedCamera];
      if (!clip || !camera || !video) return;
      const time = clip.start + this.mediaOffset + video.currentTime;
      const date = this.selectedDate;
      try {
        const blob = await captureFrame(video);
        saveBlob(blob, filename(camera, moveDate(date, Math.floor(time / DAY)), time % DAY, ".png"));
        this.message = `Snapshot downloaded (${video.videoWidth} × ${video.videoHeight}).`;
      } catch (error) { this.message = error.message; }
      this.renderPlayerMessage();
    },

    async snapshotLive(camera) {
      const picture = this._hass.states[camera.entity]?.attributes?.entity_picture || "";
      const url = new URL(picture || "/", location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith("/api/camera_proxy/")) throw new Error("Home Assistant did not supply a camera image.");
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw new Error("Camera image unavailable. Check the live stream.");
      const type = response.headers.get("content-type");
      saveBlob(await response.blob(), filename(camera, this.today(), this.currentDaySeconds(), type.includes("png") ? ".png" : ".jpg"));
    },

    downloadCurrent() {
      this.openExport(true);
    },

    reviewKey(event) {
      if (this.mode !== "playback" || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
          event.composedPath().some((node) => node.matches?.("button,a,input,textarea,select,summary,[contenteditable],[role=slider],dialog"))) return;
      const root = this.shadowRoot;
      const sync = this.sync;
      const video = sync ? sync.tracks[0]?.video : root.querySelector("#player video");
      if (!sync && !video) return;
      const clip = this.recordings[this.selectedClip];
      const jump = (amount) => sync ? this.jumpTimeline(clamp(sync.position + amount, DAY - 1)) : this.skip(amount);
      const speed = (direction) => {
        const i = this.playbackRates.indexOf(this.playbackRate);
        const rate = this.playbackRates[clamp(i + direction, this.playbackRates.length - 1)];
        const select = root.querySelector(sync ? "#sync-speed" : "#speed");
        select.value = rate;
        select.dispatchEvent(new Event("change"));
      };
      const go = (end) => {
        const trackClip = sync ? sync.tracks[0]?.clips.find(({ start, end }) => start <= sync.position && sync.position < end) : clip;
        if (!trackClip) return;
        if (sync) this.jumpTimeline(end ? trackClip.end - 1 : trackClip.start);
        else this.seekClipPosition(this.selectedClip, end ? clip.duration - 1 : 0);
      };
      const keys = {
        " ": () => sync ? sync.toggle() : root.querySelector("#play-pause").click(),
        ArrowLeft: () => jump(-10), ArrowRight: () => jump(event.shiftKey ? 30 : 10),
        ArrowUp: () => speed(1), ArrowDown: () => speed(-1), f: () => this.fullscreenVideo(video),
        m: () => { if (video) video.muted = this.playMuted = !video.muted; },
        s: () => sync ? sync.tracks[0]?.snapshot.click() : this.snapshotPlayback(video),
        Home: () => go(false), End: () => go(true),
      };
      const action = Object.hasOwn(keys, event.key) ? keys[event.key] : keys[event.key.toLowerCase()];
      if (!action) return;
      event.preventDefault();
      if (!event.repeat) action();
    },

    async openExport(currentOnly = false) {
      if (this.exportDialog?.open) return;
      const dialog = document.createElement("dialog");
      dialog.className = "review-dialog";
      this.exportDialog = dialog;
      dialog.innerHTML = `<h2>Export footage</h2>
        <p>Download NVR-generated MP4 segments to this device. Multiple segments stay separate. Export pauses playback because the NVR serves one download at a time.</p>
        <form>
          <div class="export-fields">
            <label>Camera <select name="camera">${this.cameras.map(({ name }, i) => `<option value="${i}">${esc(name)}</option>`).join("")}</select></label>
            <label>Quality <select name="quality"><option value="sub">Low</option><option value="main">High</option></select></label>
            <label>Start date <input type="date" required name="date"></label>
            <label>Start time <input type="time" step="1" required name="start"></label>
            <label>End date <input type="date" required name="enddate"></label>
            <label>End time <input type="time" step="1" required name="end"></label>
          </div>
          <div class="export-tools">
            ${[["30", "Previous 30 seconds"], ["60", "Previous 1 minute"], ["300", "Previous 5 minutes"], ["clip", "Current recording"], ["custom", "Custom time range"]].map(([value, label]) => `<button type="button" data-preset="${value}">${label}</button>`).join("")}
          </div><p>Times use ${esc(this._hass?.config?.time_zone || "UTC")}. Maximum one hour per export.</p>
          <button type="submit">Find export segments</button> <button type="button" id="export-close">Close</button>
        </form><p role="status"></p><ol class="export-results"></ol>`;
      const form = dialog.querySelector("form");
      const fields = form.elements;
      const status = dialog.querySelector("[role=status]");
      const result = dialog.querySelector("ol");
      const track = this.sync?.tracks[0];
      const current = this.reviewPosition();
      const clip = track ? track.clips[clipsAt(track.clips, current)] : this.recordings[this.selectedClip];
      const date = this.selectedDate;
      let generation = 0;
      let request;
      let downloading = false;
      const writeTime = (field, dateField, position) => {
        fields[dateField].value = moveDate(date, Math.floor(position / DAY));
        fields[field].value = wallInput((position % DAY + DAY) % DAY);
      };
      const preset = (value) => {
        if (value === "custom") { fields.date.focus(); return; }
        if (!clip && current == null) { status.textContent = "Select footage to use a playback position preset."; return; }
        const end = value === "clip" ? clip?.end : Math.floor(current);
        if (!Number.isFinite(end)) return;
        writeTime("start", "date", value === "clip" ? clip.start : end - Number(value));
        writeTime("end", "enddate", end);
      };
      fields.camera.value = String(this.selectedCamera);
      fields.quality.value = this.sync ? "sub" : this.resolution;
      writeTime("start", "date", clip?.start ?? 0);
      writeTime("end", "enddate", clip?.end ?? 300);
      const invalidate = () => { generation++; result.replaceChildren(); if (!downloading) status.textContent = ""; };
      form.oninput = invalidate;
      dialog.querySelectorAll("[data-preset]").forEach((button) => { button.onclick = () => { invalidate(); preset(button.dataset.preset); }; });
      dialog.querySelector("#export-close").onclick = () => dialog.close();
      dialog.onclose = () => { generation++; request?.abort(); dialog.remove(); if (this.exportDialog === dialog) this.exportDialog = null; };
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (downloading) return;
        const job = ++generation;
        result.replaceChildren();
        const camera = this.cameras[Number(fields.camera.value)];
        const fromDate = fields.date.value;
        const toDate = fields.enddate.value;
        const from = wallSeconds(fields.start.value);
        const to = wallSeconds(fields.end.value);
        const span = to - from + (toDate === fromDate ? 0 : DAY);
        if (!camera || !fromDate || !toDate || !Number.isFinite(span) || span <= 0 || span > 3600 ||
            (toDate !== fromDate && toDate !== moveDate(fromDate, 1))) {
          status.textContent = "Choose an end after the start and no more than one hour later.";
          return;
        }
        const ranges = toDate === fromDate ? [[fromDate, from, to]] : [[fromDate, from, DAY], [toDate, 0, to]];
        if (ranges.some(([day, a, b]) => this.dayTransitions(day).some(({ start, end }) => a < end && b > start))) {
          status.textContent = "This range crosses a repeated or missing local clock hour. Choose an unambiguous range.";
          return;
        }
        status.textContent = "Finding recordings…";
        try {
          const dates = await datesFor(this, camera, fields.quality.value);
          let gaps = 0;
          const segments = [];
          for (const [day, a, b] of ranges) {
            if (job !== generation) return;
            const pieces = overlaps(await clipsFor(this, dates, day), a, b);
            gaps += pieces.gaps;
            segments.push(...pieces.segments.map((piece) => ({ ...piece, day })));
          }
          if (job !== generation) return;
          status.textContent = `${segments.length} separate MP4 segment${segments.length === 1 ? "" : "s"}.${gaps ? ` No footage for ${fmtDuration(gaps)} of this range.` : ""}${segments.length ? " Download one segment at a time." : ""}`;
          for (const { clip: piece, day, start, end } of segments) {
            const row = document.createElement("li");
            const button = Object.assign(document.createElement("button"), {
              textContent: `Download ${day} ${wallInput(start)}–${end === DAY ? "24:00:00" : wallInput(end)}`,
            });
            row.append(button);
            result.append(row);
            button.onclick = async () => {
              if (downloading) return;
              downloading = true;
              button.disabled = true;
              this.stopVideo();
              this.sync?.stop();
              this.sync = null;
              this.syncCount = 1;
              this.renderBody();
              request = new AbortController();
              let lastMiB = -1;
              try {
                status.textContent = "Downloading from NVR…";
                const blob = await readFootage(this, boundedId(piece, day, start, end),
                  AbortSignal.any([request.signal, AbortSignal.timeout(120000)]), (length) => {
                    const mib = Math.floor(length / 1048576);
                    if (mib !== lastMiB) status.textContent = `Downloading from NVR… ${lastMiB = mib} MiB`;
                  });
                if (!dialog.open) return;
                saveBlob(blob, filename(camera, day, start, "_NVR.mp4"));
                status.textContent = "MP4 saved by the browser. Checking local decode…";
                try {
                  const decoded = await inspectMp4(blob);
                  if (!dialog.open) return;
                  const approximate = Math.abs(decoded.duration - (end - start)) > 3;
                  status.textContent = `MP4 downloaded. First frame decoded at ${decoded.width} × ${decoded.height}${
                    Number.isFinite(decoded.duration) ? `; ${decoded.duration.toFixed(1)} s` : ""
                  }.${approximate ? " Actual length differed from requested bounds; check the saved footage." : ""}`;
                } catch {
                  if (dialog.open) status.textContent = "MP4 downloaded, but the browser could not verify decoding. Try Low quality or open it in a compatible player.";
                }
              } catch (error) {
                if (dialog.open) status.textContent = error.name === "TimeoutError" ? "NVR download timed out. Try a shorter segment." : error.message;
              } finally {
                downloading = false;
                button.disabled = false;
              }
            };
          }
        } catch (error) {
          if (job === generation) status.textContent = error.message;
        }
      };
      this.shadowRoot.append(dialog);
      dialog.showModal();
      if (currentOnly) form.requestSubmit();
    },

    async loadRetention(container) {
      if (!container || container.dataset.loading) return;
      container.dataset.loading = "true";
      container.textContent = "Reading recording dates…";
      const list = document.createElement("ul");
      for (const camera of this.cameras) {
        if (!this.isConnected || !container.isConnected) return;
        const line = document.createElement("li");
        try {
          const days = [...new Set((await datesFor(this, camera, "sub")).map(({ title }) => this.dateText(title)).filter(Boolean))].sort();
          const missing = days.length && Math.round((Date.parse(days.at(-1)) - Date.parse(days[0])) / 86400000) + 1 - days.length;
          line.textContent = days.length ?
            `${camera.name}: ${days[0]} to ${days.at(-1)} · ${days.length} days listed${missing > 0 ? ` · ${missing} unlisted days; check recording if unexpected` : ""}` :
            `${camera.name}: No dates returned. Check camera recording and NVR connectivity.`;
        } catch { line.textContent = `${camera.name}: History unavailable. Check NVR connection.`; }
        list.append(line);
      }
      const note = document.createElement("p");
      note.textContent = "Oldest/newest dates shown are within Home Assistant’s 31-day query window, not the NVR’s true retention. Check overwrite and disk health in the NVR console.";
      container.replaceChildren(note, list);
    },

    bindRetention() {
      const panel = this.shadowRoot.querySelector(".system");
      if (!panel) return;
      panel.ontoggle = () => { if (panel.open) this.loadRetention(panel.querySelector(".retention")); };
      panel.querySelector("#doorbell-test").onclick = () => showDoorbellPreview(this._hass, { simulated: true });
    },
  };
}
