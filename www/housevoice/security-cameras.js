import { reviewMethods, REVIEW_STYLES } from "./security-review.js?v=3";

(() => {
  const TAG = "housevoice-security-cameras";
  const ROOT = "media-source://reolink";
  const CACHE_TTL = 120000;
  const PLAYBACK_RATES = [0.5, 1, 1.5, 2, 4, 8, 16];
  const GROUP_SIZES = [1800, 3600];
  const EVENT_ICONS = {
    Motion: "motion-sensor",
    Person: "account",
    Vehicle: "car",
    Animal: "paw",
    Dog_Cat: "paw",
    Doorbell: "doorbell-video",
  };

  const esc = (value) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  const normalize = (value) =>
    String(value ?? "")
      .toLowerCase()
      .replace(/\b(fluent|camera|poe)\b/g, "")
      .replace(/[^a-z0-9]/g, "");
  const mediaId = (item) =>
    item?.media_content_id ||
    (item?.domain
      ? `media-source://${item.domain}${item.identifier ? `/${item.identifier}` : ""}`
      : "");
  const children = (item) => item?.children || [];
  const parseDuration = (value) => {
    const parts = String(value || "").split(":").map(Number);
    return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : 0;
  };
  const clockSeconds = (value) => {
    const match = String(value || "").match(/(\d{2}):(\d{2}):(\d{2})/);
    return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
  };
  const fmtTime = (seconds) =>
    new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit", second: "2-digit" }).format(
      new Date(2000, 0, 1, 0, 0, Math.max(0, seconds || 0))
    );
  const fmtDuration = (seconds) => {
    const value = Math.max(0, Number(seconds) || 0);
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    const secs = Math.floor(value % 60);
    return hours
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
      : `${minutes}:${String(secs).padStart(2, "0")}`;
  };
  const nvrTimeId = (date, seconds) => {
    const [year, month, day] = String(date || "").split("-").map(Number);
    const value = new Date(Date.UTC(year, month - 1, day, 0, 0, Math.max(0, Math.floor(seconds))));
    return `${value.getUTCFullYear()}${String(value.getUTCMonth() + 1).padStart(2, "0")}${String(
      value.getUTCDate()
    ).padStart(2, "0")}${String(value.getUTCHours()).padStart(2, "0")}${String(
      value.getUTCMinutes()
    ).padStart(2, "0")}${String(value.getUTCSeconds()).padStart(2, "0")}`;
  };
  const fmtBytes = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return value || "Unavailable";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let n = number;
    let index = 0;
    while (n >= 1024 && index < units.length - 1) {
      n /= 1024;
      index += 1;
    }
    return `${n.toFixed(index > 2 ? 1 : 0)} ${units[index]}`;
  };

  class HouseVoiceSecurityCameras extends HTMLElement {
    setConfig(config) {
      this.config = {
        mode: config?.mode || "live",
        cameras: config?.cameras || [
          {
            name: "Front Door",
            entity: "camera.front_door_fluent_2",
            record: "switch.front_door_record_2",
            channel: 4,
          },
          {
            name: "Garage",
            entity: "camera.garage_fluent_2",
            record: "switch.garage_record_2",
            channel: 5,
          },
        ],
        nvrRecord: config?.nvr_record || "switch.control_room_reolink_recorder_record",
        hdd: config?.hdd || "sensor.rln8_410_hdd_0_storage",
      };
      this.mode = this.config.mode;
      this.resolution = "sub";
      this.cache = new Map();
      this.initReview();
      this.cameras = [...this.config.cameras];
      this.recordings = [];
      this.events = [];
      this.selectedCamera = 0;
      this.selectedDate = "";
      this.selectedClip = -1;
      this.eventType = "all";
      this.playbackRate = 1;
      const rateProbe = document.createElement("video");
      this.playbackRates = PLAYBACK_RATES.filter((rate) => {
        try {
          rateProbe.playbackRate = rate;
          return rateProbe.playbackRate === rate;
        } catch {
          return false;
        }
      });
      this.groupSize = 1800;
      this.mediaOffset = 0;
      this.currentPosition = 0;
      this.scrubberDragging = false;
      this.pendingAutoplay = true;
      this.positionFrame = 0;
      this.requested = new URLSearchParams(location.search);
      if (["sub", "main"].includes(this.requested.get("quality"))) {
        this.resolution = this.requested.get("quality");
      }
      this.loading = false;
      this.message = "";
      this.url = "";
      this.urlResolvedAt = 0;
      this.retryFreshUrl = true;
      this.recovering = false;
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.renderShell();
    }

    set hass(value) {
      this._hass = value;
      if (!this.initialized) {
        this.initialized = true;
        this.discover().catch((error) => this.fail(error));
      }
      this.updateHealth();
      this.updateStreams();
    }

    connectedCallback() {
      document.addEventListener("visibilitychange", (this.visibilityHandler = () => {
        this.updateStreams();
        if (!document.hidden) return;
        if (this.mode === "playback") {
          this.syncResume = this.reviewPosition();
          this.sync?.stop();
          this.sync = null;
          this.syncCount = 1;
          this.stopVideo();
          this.renderBody();
        }
        this.shadowRoot.querySelector("dialog[open]:not(.review-dialog)")?.close();
      }));
      this.addEventListener("keydown", (this.reviewKeyHandler = (event) => this.reviewKey(event)));
    }

    disconnectedCallback() {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
      this.removeEventListener("keydown", this.reviewKeyHandler);
      this.clearReview();
      this.releaseStreams();
      this.stopVideo();
    }

    getCardSize() {
      return 12;
    }

    async browse(id, force = false) {
      const key = id || ROOT;
      const cached = this.cache.get(key);
      if (!force && cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
      if (this.browsePending.has(key)) return this.browsePending.get(key);
      const pending = this._hass.callWS({
        type: "media_source/browse_media",
        media_content_id: key,
      }).then((value) => {
        this.cache.set(key, { at: Date.now(), value });
        if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value);
        return value;
      }).finally(() => {
        this.browsePending.delete(key);
      });
      this.browsePending.set(key, pending);
      return pending;
    }

    mediaId(item) { return mediaId(item); }

    deepLinkTime() {
      const value = this.requested.get("time");
      return value !== null && /^\d+$/.test(value) && Number(value) < 86400 ? Number(value) : null;
    }

    async discover() {
      this.loading = true;
      this.renderBody();
      const root = await this.browse(ROOT, true);
      const discovered = children(root);
      const states = Object.values(this._hass.states).filter(
        (state) => state.entity_id.startsWith("camera.") && state.state !== "unavailable"
      );
      this.cameras = discovered.map((item) => {
        const title = item.title || "Camera";
        const identifier = item.identifier || mediaId(item).split("/").pop();
        const channel = Number(String(identifier).split("|")[2]);
        const configured = this.config.cameras.find(
          (camera) => camera.channel === channel || normalize(camera.name) === normalize(title)
        );
        const state =
          states.find((candidate) => candidate.entity_id === configured?.entity) ||
          states.find((candidate) => normalize(candidate.attributes?.friendly_name) === normalize(title)) ||
          states.find((candidate) => normalize(candidate.attributes?.friendly_name).includes(normalize(title)));
        return {
          name: title,
          channel,
          media: mediaId(item),
          entity: state?.entity_id || configured?.entity || "",
          record: configured?.record || "",
        };
      });
      if (!this.cameras.length) this.cameras = [...this.config.cameras];
      const requestedChannel = Number(this.requested.get("camera"));
      const requestedCamera = this.cameras.findIndex((camera) => camera.channel === requestedChannel);
      if (requestedCamera >= 0) this.selectedCamera = requestedCamera;
      if (this.requested.get("date")) this.selectedDate = this.requested.get("date");
      if (!this.selectedDate) this.selectedDate = this.today();
      this.selectedCamera = Math.min(this.selectedCamera, this.cameras.length - 1);
      this.loading = false;
      this.renderBody();
      if (this.mode !== "live") await this.loadDates();
    }

    async cameraResolutions(camera = this.cameras[this.selectedCamera]) {
      if (!camera) return [];
      if (!camera.media) {
        const root = await this.browse(ROOT);
        const match = children(root).find(
          (item) =>
            Number(String(item.identifier || "").split("|")[2]) === camera.channel ||
            normalize(item.title) === normalize(camera.name)
        );
        camera.media = mediaId(match);
      }
      return children(await this.browse(camera.media));
    }

    async resolutionNode(stream = this.resolution, camera = this.cameras[this.selectedCamera]) {
      const resolutions = await this.cameraResolutions(camera);
      return (
        resolutions.find((item) => String(item.identifier || "").endsWith(`|${stream}`)) ||
        resolutions.find((item) => item.title?.toLowerCase().includes(stream === "main" ? "high" : "low"))
      );
    }

    async loadDates() {
      const generation = ++this.dayGeneration;
      this.loading = true;
      this.message = "";
      this.recordings = [];
      this.eventFolders = [];
      this.renderBody();
      try {
        const resolution = await this.resolutionNode();
        if (generation !== this.dayGeneration) return;
        const dateRoot = await this.browse(mediaId(resolution));
        if (generation !== this.dayGeneration) return;
        this.dateItems = children(dateRoot).sort(
          (a, b) => this.dateValue(b.title) - this.dateValue(a.title)
        );
        if (!this.selectedDate) this.selectedDate = this.today();
        await this.loadDay();
      } catch (error) {
        if (generation === this.dayGeneration) this.fail(error);
      }
    }

    async loadDay() {
      const generation = ++this.dayGeneration;
      this.markerEpoch++;
      this.recordings = [];
      this.eventFolders = [];
      this.sync?.stop();
      this.sync = null;
      if (!this.selectedDate) {
        this.recordings = [];
        this.events = [];
        this.loading = false;
        this.renderBody();
        return;
      }
      this.loading = true;
      this.renderBody();
      try {
        const item = this.dateItems.find(
          (candidate) => this.dateText(candidate.title) === this.selectedDate
        );
        if (!item) {
          this.recordings = [];
          this.events = [];
          this.eventFolders = [];
          this.loading = false;
          this.message = "No NVR recordings are available on this date.";
          this.renderBody();
          return;
        }
        const day = await this.browse(mediaId(item), true);
        if (generation !== this.dayGeneration) return;
        const all = children(day);
        this.eventFolders = all.filter((entry) => entry.can_expand && !entry.can_play);
        const clips = all.filter((entry) => entry.can_play).map((entry) => this.toClip(entry));
        const recordingKeys = new Set();
        this.recordings = clips.filter((clip) => {
          const key = `${clip.start}`;
          if (recordingKeys.has(key)) return false;
          recordingKeys.add(key);
          return true;
        });
        this.recordings.sort((a, b) => a.start - b.start);
        this.selectedClip = Math.min(this.selectedClip, this.recordings.length - 1);
        if (this.mode === "events") await this.loadEvents(generation);
        if (generation !== this.dayGeneration) return;
        this.loading = false;
        this.renderBody();
      } catch (error) {
        if (generation === this.dayGeneration) this.fail(error);
      }
    }

    toClip(item, event = "") {
      const title = item.title || "";
      const parts = title.split(/\s+/);
      const start = clockSeconds(parts[0]);
      const duration = parseDuration(parts[1]);
      return {
        item,
        id: mediaId(item),
        title,
        start,
        duration,
        end: start + duration,
        event,
      };
    }

    groupedRecordings() {
      if (!GROUP_SIZES.includes(this.groupSize)) this.groupSize = 1800;
      const groups = [];
      for (let start = 0; start < 86400; start += this.groupSize) {
        const end = Math.min(86400, start + this.groupSize);
        const clips = this.recordings
          .map((clip, index) => ({ clip, index }))
          .filter(({ clip }) => clip.start < end && clip.end > start);
        if (!clips.length) continue;
        const spans = clips
          .map(({ clip }) => [Math.max(start, clip.start), Math.min(end, clip.end)])
          .sort((a, b) => a[0] - b[0]);
        const merged = [];
        spans.forEach(([spanStart, spanEnd]) => {
          const previous = merged[merged.length - 1];
          if (previous && spanStart <= previous[1] + 2) previous[1] = Math.max(previous[1], spanEnd);
          else merged.push([spanStart, spanEnd]);
        });
        const coverage = merged.reduce((total, span) => total + span[1] - span[0], 0);
        groups.push({ start, end, clips, spans: merged, coverage });
      }
      return groups;
    }

    selectedGroupStart() {
      if (this.sync) return Math.floor(this.sync.position / this.groupSize) * this.groupSize;
      const clip = this.recordings[this.selectedClip];
      return clip ? Math.floor(clip.start / this.groupSize) * this.groupSize : -1;
    }

    sourceAtOffset(source, offset) {
      if (!source?.id || offset <= 0) return source?.id;
      const marker = source.id.indexOf("FILE|");
      if (marker < 0) return source.id;
      const prefix = source.id.slice(0, marker);
      const parts = source.id.slice(marker).split("|");
      if (parts.length < 7) return source.id;
      parts[parts.length - 2] = nvrTimeId(this.selectedDate, source.start + offset);
      parts[parts.length - 1] = nvrTimeId(this.selectedDate, source.start + source.duration);
      return `${prefix}${parts.join("|")}`;
    }

    dateValue(value) {
      const parts = String(value || "").split(/[/-]/).map(Number);
      return parts.length === 3 ? parts[0] * 10000 + parts[1] * 100 + parts[2] : 0;
    }

    dateText(value) {
      const parts = String(value || "").split(/[/-]/).map(Number);
      return parts.length === 3
        ? `${String(parts[0]).padStart(4, "0")}-${String(parts[1]).padStart(2, "0")}-${String(
            parts[2]
          ).padStart(2, "0")}`
        : "";
    }

    today() {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: this._hass?.config?.time_zone || "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      return `${values.year}-${values.month}-${values.day}`;
    }

    currentDaySeconds() {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: this._hass?.config?.time_zone || "UTC",
        hourCycle: "h23",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).formatToParts(new Date());
      const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      return Number(values.hour) * 3600 + Number(values.minute) * 60 + Number(values.second);
    }

    async loadEvents(generation) {
      const groups = await Promise.all(
        this.eventFolders.map(async (folder) => {
          const event = String(folder.title || "").replaceAll(" ", "_");
          const result = await this.browse(mediaId(folder), true);
          return children(result)
            .filter((entry) => entry.can_play)
            .map((entry) => this.toClip(entry, event));
        })
      );
      if (generation !== this.dayGeneration) return;
      const seen = new Set();
      this.events = groups
        .flat()
        .filter((clip) => {
          const key = `${clip.event}|${clip.start}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((a, b) => a.start - b.start);
    }

    async selectCamera(index) {
      if (index === this.selectedCamera) return;
      this.stopVideo();
      this.syncResume = this.sync?.position;
      this.sync?.stop();
      this.sync = null;
      this.selectedCamera = index;
      this.selectedClip = -1;
      this.mediaOffset = 0;
      this.currentPosition = 0;
      this.selectedDate = "";
      this.dateItems = [];
      await this.loadDates();
    }

    async selectResolution(value) {
      if (value === this.resolution) return;
      this.stopVideo();
      this.resolution = value;
      this.selectedClip = -1;
      this.mediaOffset = 0;
      this.currentPosition = 0;
      await this.loadDates();
    }

    async selectDate(value) {
      this.stopVideo();
      this.syncResume = this.sync?.position;
      this.message = "";
      this.selectedDate = value;
      this.selectedClip = -1;
      this.mediaOffset = 0;
      this.currentPosition = 0;
      await this.loadDay();
    }

    async play(index, eventId = "", preserveRetry = false, offset = 0, shouldPlay = true) {
      const source = eventId
        ? this.events.find((clip) => clip.id === eventId)
        : this.recordings[index];
      if (!source) return;
      if (this.sync && !preserveRetry) {
        this.jumpTimeline(source.start + offset);
        return;
      }
      const activeElement = this.shadowRoot.activeElement;
      if (activeElement?.matches("#player video")) this.keyboardPlayback = true;
      this.stopVideo();
      const generation = this.mediaGeneration;
      this.selectedClip = this.recordings.findIndex((clip) => clip.id === source.id);
      if (this.selectedClip < 0) {
        const nearest = this.recordings.findIndex(
          (clip) => source.start >= clip.start && source.start < clip.end
        );
        this.selectedClip = nearest;
      }
      const selected = this.recordings[this.selectedClip] || source;
      this.mediaOffset = Math.max(0, Math.min(selected.duration - 0.25, Number(offset) || 0));
      this.currentPosition = this.mediaOffset;
      this.pendingAutoplay = shouldPlay;
      this.message = "";
      this.loadingVideo = true;
      this.renderPlayer();
      try {
        const resolved = await this._hass.callWS({
          type: "media_source/resolve_media",
          media_content_id: this.sourceAtOffset(selected, this.mediaOffset),
        });
        if (generation !== this.mediaGeneration || !this.isConnected || document.hidden) return;
        this.url = this._hass.hassUrl(resolved.url);
        this.urlResolvedAt = Date.now();
        if (!preserveRetry) this.retryFreshUrl = true;
        this.loadingVideo = false;
        this.renderPlayer();
        this.updateSelectedGroup();
      } catch (error) {
        if (generation !== this.mediaGeneration) return;
        this.loadingVideo = false;
        this.message = "Playback could not be opened. Check the NVR connection and try again.";
        this.renderPlayer();
      }
    }

    async recoverPlayback() {
      if (this.recovering) return;
      this.recovering = true;
      try {
        if (this.retryFreshUrl && this.selectedClip >= 0) {
          this.retryFreshUrl = false;
          await this.play(this.selectedClip, "", true, this.currentPosition, this.pendingAutoplay);
          return;
        }
        if (this.resolution === "main") {
          const wantedStart = (this.recordings[this.selectedClip]?.start || 0) + this.currentPosition;
          const shouldPlay = this.pendingAutoplay;
          this.message = "High-resolution playback is not supported here. Loading low resolution.";
          await this.selectResolution("sub");
          const index = this.recordings.findIndex((clip) => clip.end > wantedStart);
          if (index >= 0) await this.play(index, "", false, Math.max(0, wantedStart - this.recordings[index].start), shouldPlay);
          return;
        }
        this.message = "Playback failed after refreshing the temporary URL.";
        this.renderPlayerMessage();
      } finally {
        this.recovering = false;
      }
    }

    seekClock(value) {
      if (value) this.jumpTimeline(clockSeconds(`${value}:00`));
    }

    async skip(seconds) {
      const video = this.shadowRoot.querySelector("video");
      if (!video) return;
      const current = this.recordings[this.selectedClip];
      if (!current) return;
      const absoluteTarget = current.start + this.mediaOffset + video.currentTime + seconds;
      const index = this.recordings.findIndex(
        (clip) => absoluteTarget >= clip.start && absoluteTarget < clip.end
      );
      if (index >= 0) {
        await this.seekClipPosition(index, absoluteTarget - this.recordings[index].start);
        return;
      }
      const adjacent =
        seconds > 0
          ? this.recordings.findIndex((clip) => clip.start > absoluteTarget)
          : this.recordings.findLastIndex((clip) => clip.end <= absoluteTarget);
      this.message =
        adjacent >= 0
          ? `No recording covers ${fmtTime(absoluteTarget)}. Use ${
              seconds > 0 ? "Next" : "Previous"
            } to cross the gap.`
          : seconds > 0
            ? "End of available recordings."
            : "Start of available recordings.";
      this.renderPlayerMessage();
    }

    async seekClipPosition(index, offset, shouldPlay) {
      const video = this.shadowRoot.querySelector("video");
      const wasPlaying = shouldPlay ?? (video ? !video.paused : this.pendingAutoplay);
      const clip = this.recordings[index];
      if (!clip) return;
      const target = Math.max(0, Math.min(clip.duration - 0.25, Number(offset) || 0));
      if (index === this.selectedClip && video) {
        const mediaTime = target - this.mediaOffset;
        for (let range = 0; range < video.seekable.length; range += 1) {
          if (
            mediaTime >= video.seekable.start(range) - 0.1 &&
            mediaTime <= video.seekable.end(range) + 0.1
          ) {
            video.currentTime = Math.max(0, mediaTime);
            this.currentPosition = target;
            this.updateProgress();
            if (wasPlaying) await video.play().catch(() => {});
            return;
          }
        }
      }
      this.message = "Opening the NVR recording at the selected time…";
      await this.play(index, "", false, target, wasPlaying);
    }

    autoAdvance() {
      const current = this.recordings[this.selectedClip];
      const next = this.recordings[this.selectedClip + 1];
      if (current && next && next.start - current.end <= 2) {
        this.play(this.selectedClip + 1, "", false, 0, true);
      }
      else {
        this.message = next ? "Playback stopped at a recording gap." : "End of available recordings.";
        this.renderPlayerMessage();
      }
    }

    openEvent(clip) {
      const url = `/housevoice-cameras/playback?camera=${encodeURIComponent(
        this.cameras[this.selectedCamera]?.channel || ""
      )}&date=${encodeURIComponent(this.selectedDate)}&time=${clip.start}`;
      history.pushState(null, "", url);
      window.dispatchEvent(new CustomEvent("location-changed"));
    }

    stopVideo() {
      this.mediaGeneration++;
      this.loadingVideo = false;
      this.scrubberDragging = false;
      cancelAnimationFrame(this.positionFrame);
      this.positionFrame = 0;
      const video = this.shadowRoot?.querySelector("#player video");
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      this.url = "";
    }

    updateProgress(previewPosition) {
      const video = this.shadowRoot?.querySelector("video");
      const clip = this.recordings[this.selectedClip];
      if (!clip) return;
      const position = Math.max(
        0,
        Math.min(
          clip.duration,
          previewPosition ?? this.mediaOffset + (Number(video?.currentTime) || 0)
        )
      );
      if (!this.scrubberDragging && previewPosition === undefined) this.currentPosition = position;
      const range = this.shadowRoot.querySelector("#playback-scrubber");
      const elapsed = this.shadowRoot.querySelector("#elapsed");
      const recordingTime = this.shadowRoot.querySelector("#recording-time");
      const playPause = this.shadowRoot.querySelector("#play-pause");
      if (range && !this.scrubberDragging) range.value = String(position);
      if (elapsed) elapsed.textContent = `${fmtDuration(position)} / ${fmtDuration(clip.duration)}`;
      if (recordingTime) recordingTime.textContent = fmtTime(clip.start + position);
      if (playPause && video && playPause.dataset.paused !== String(video.paused)) {
        playPause.dataset.paused = String(video.paused);
        playPause.innerHTML = `<ha-icon icon="mdi:${video.paused ? "play" : "pause"}"></ha-icon>${
          video.paused ? "Play" : "Pause"
        }`;
      }
      this.markTimelinePosition(clip.start + position);
    }

    startProgressLoop() {
      cancelAnimationFrame(this.positionFrame);
      const tick = () => {
        const video = this.shadowRoot?.querySelector("video");
        if (!video) return;
        if (!this.scrubberDragging) this.updateProgress();
        if (!video.paused && !video.ended) this.positionFrame = requestAnimationFrame(tick);
      };
      this.positionFrame = requestAnimationFrame(tick);
    }

    updateSelectedGroup() {
      const selectedStart = this.selectedGroupStart();
      const list = this.shadowRoot?.querySelector(".recording-list");
      this.shadowRoot?.querySelectorAll("[data-group]").forEach((node) => {
        const selected = Number(node.dataset.group) === selectedStart;
        node.classList.toggle("selected", selected);
        if (selected && list) {
          const top = node.offsetTop - list.offsetTop;
          const bottom = top + node.offsetHeight;
          if (top < list.scrollTop) list.scrollTo({ top, behavior: "smooth" });
          else if (bottom > list.scrollTop + list.clientHeight) {
            list.scrollTo({ top: bottom - list.clientHeight, behavior: "smooth" });
          }
        }
      });
    }

    setBuffering(buffering) {
      const status = this.shadowRoot?.querySelector("#buffer-state");
      if (!status) return;
      status.textContent = buffering
        ? `Buffering at ${this.playbackRate}×…`
        : this.playbackRate >= 8
          ? `${this.playbackRate}× playback may pause while the NVR buffers.`
          : "";
    }

    releaseStreams() {
      this.shadowRoot?.querySelectorAll("ha-camera-stream").forEach((stream) => stream.remove());
    }

    updateStreams() {
      if (!this._hass || this.mode !== "live") return;
      const active = document.visibilityState === "visible" && this.isConnected;
      this.shadowRoot.querySelectorAll("[data-stream]").forEach((host) => {
        const entity = host.dataset.stream;
        const state = this._hass.states[entity];
        const existing = host.querySelector("ha-camera-stream");
        if (!active || !state || state.state === "unavailable") {
          existing?.remove();
          return;
        }
        if (!existing) {
          const stream = document.createElement("ha-camera-stream");
          stream.hass = this._hass;
          stream.stateObj = state;
          stream.controls = false;
          stream.muted = true;
          stream.setAttribute("muted", "");
          host.append(stream);
        } else {
          existing.hass = this._hass;
          existing.stateObj = state;
        }
      });
    }

    updateHealth() {
      if (!this._hass || !this.shadowRoot) return;
      this.shadowRoot.querySelectorAll("[data-state]").forEach((node) => {
        const state = this._hass.states[node.dataset.state];
        node.textContent = state?.state || "unavailable";
        node.classList.toggle("good", ["on", "idle", "streaming"].includes(state?.state));
        node.classList.toggle("bad", !state || ["off", "unavailable", "unknown"].includes(state.state));
      });
      const state = this._hass.states[this.config.nvrRecord]?.state;
      const online = this.shadowRoot.querySelector("[data-nvr-online]");
      const warning = this.shadowRoot.querySelector("[data-recording-warning]");
      if (online) online.textContent = ["on", "off"].includes(state) ? "Online" : "Unreachable or unavailable";
      if (warning) {
        const off = this.cameras.filter((camera) => this._hass.states[camera.record]?.state === "off");
        const text = [
          state === "off" ? "Global recording is off; check the NVR if this is unexpected." : "",
          !["on", "off"].includes(state) ? "Check power/network and the Reolink integration; NVR state is unavailable." : "",
          off.length ? `Recording is off for ${off.map(({ name }) => name).join(", ")}; check those channels.` : "",
        ].filter(Boolean).join(" ");
        if (warning.textContent !== text) warning.textContent = text;
      }
    }

    fail(error) {
      this.loading = false;
      this.message = error?.message || String(error);
      this.renderBody();
    }

    renderShell() {
      this.shadowRoot.innerHTML = `
        <style>
          :host{display:block;--navy:#071927;--panel:#10283d;--panel2:#0b2134;--blue:#39aeff;--gold:#ffd27a;
            --text:#f4f8fb;--muted:#9fb3c7;color:var(--text);font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
          ha-card{min-height:calc(100dvh - 72px);box-sizing:border-box;padding:clamp(24px,3vw,42px) clamp(14px,2vw,28px) clamp(14px,2vw,28px);
             border:0;border-radius:0;background:radial-gradient(circle at 90% 0,rgba(57,174,255,.15),transparent 34%),var(--navy);color:var(--text)}
          *{box-sizing:border-box}.top{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-bottom:24px;position:relative;z-index:1}
          .brand{display:flex;align-items:center;gap:12px}.brand ha-icon{color:var(--blue);--mdc-icon-size:31px}
          h1{font-size:clamp(23px,3vw,34px);margin:0}.eyebrow{color:var(--blue);font-size:12px;font-weight:800;letter-spacing:.16em;text-transform:uppercase}
          nav{display:flex;gap:5px;padding:5px;background:#06131f;border:1px solid rgba(146,180,207,.18);border-radius:14px}
          nav a{display:flex;gap:7px;align-items:center;color:var(--muted);text-decoration:none;padding:9px 13px;border-radius:10px;font-weight:700}
          nav a.active{background:var(--panel);color:var(--text)}nav ha-icon{--mdc-icon-size:19px}
          .panel,.camera-card,.event,.health-item{background:linear-gradient(145deg,rgba(16,40,61,.98),rgba(9,29,46,.98));
            border:1px solid rgba(146,180,207,.2);border-radius:18px;box-shadow:0 16px 32px rgba(0,0,0,.16)}
          .camera-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:16px}
          .camera-card{overflow:hidden;cursor:pointer}.stream{aspect-ratio:16/9;background:#030b12;display:grid;place-items:center;position:relative}
          .stream ha-camera-stream{width:100%;height:100%}.stream .offline{color:var(--muted);text-align:center}.stream .offline ha-icon{--mdc-icon-size:42px}
          .camera-meta{padding:13px 15px;display:flex;align-items:center;justify-content:space-between}
          .camera-name{font-size:17px;font-weight:800}.status{display:flex;align-items:center;gap:7px;color:var(--muted);font-size:13px}
          .dot{width:8px;height:8px;border-radius:50%;background:#7c8791}.online .dot,.good .dot{background:#4ee49a;box-shadow:0 0 9px #4ee49a}.offline-state .dot,.bad .dot{background:#ff7085}
          main{position:relative;z-index:0}.controls{display:flex;flex-wrap:wrap;gap:9px;align-items:end;margin-bottom:18px}.field{display:grid;gap:5px;min-width:150px;flex:1}
          label{color:var(--muted);font-size:12px;font-weight:700}select,input,button{font:inherit}
          select,input[type=date]{width:100%;padding:10px 12px;color:var(--text);background:#06131f;border:1px solid rgba(146,180,207,.3);border-radius:10px}
          button,.button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:9px 12px;border:1px solid rgba(57,174,255,.4);
            border-radius:10px;background:#0b2b45;color:var(--text);font-weight:750;cursor:pointer;text-decoration:none}
          button:hover,.button:hover{border-color:var(--blue)}button:disabled{opacity:.4;cursor:default}
          .playback{display:grid;grid-template-columns:minmax(0,1fr) minmax(290px,350px);gap:16px;align-items:start}.player{padding:14px}
          .video-shell{aspect-ratio:16/9;background:#02070b;border-radius:12px;overflow:hidden;display:grid;place-items:center}
          video{width:100%;height:100%;object-fit:contain;background:#02070b;display:block}.video-empty{width:100%;height:100%;display:grid;place-items:center;color:var(--muted)}
          .transport{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.transport button,.transport .button{min-height:46px}
          #play-pause{background:#1678b8;min-width:108px}.message{min-height:22px;color:var(--gold);font-size:13px;margin-top:8px}
          .scrubber{margin-top:12px;padding:12px;background:#06131f;border-radius:12px}.scrubber input{width:100%;accent-color:var(--blue);cursor:pointer;touch-action:none}
          .scrubber-meta{display:flex;justify-content:space-between;gap:12px;color:var(--muted);font-size:12px;margin-top:6px}.scrubber-meta strong{color:var(--text)}
          .buffer-state{min-height:18px;color:var(--gold);font-size:12px;margin-top:5px}.timeline-wrap{padding:14px;margin-top:16px}
          .timeline{height:66px;position:relative;background:linear-gradient(90deg,#06131f,#06131f);border-radius:10px;overflow:hidden;cursor:crosshair;touch-action:none}
          .timeline-future{position:absolute;top:0;bottom:0;background:rgba(120,132,143,.22)}
          .coverage{position:absolute;top:16px;height:30px;background:linear-gradient(90deg,#168be0,#39aeff);min-width:2px;border-radius:3px}
          .timeline-position{position:absolute;top:7px;bottom:7px;width:3px;background:#ffd27a;box-shadow:0 0 8px #ffd27a;z-index:3;pointer-events:none}
          .ticks{display:flex;justify-content:space-between;color:var(--muted);font-size:10px;margin-top:5px}
          .recording-list{max-height:72vh;overflow:auto;padding:12px;scroll-behavior:smooth}.group-toggle{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px}
          .group-toggle button.active{background:#1678b8;border-color:var(--blue)}.recording-group{padding:10px;border-radius:12px;color:var(--muted);cursor:pointer;margin-bottom:7px;border:1px solid transparent}
          .recording-group:hover,.recording-group.selected{background:#173750;color:var(--text);border-color:rgba(57,174,255,.45)}
          .group-head{display:flex;justify-content:space-between;gap:8px;align-items:center}.group-head strong{font-size:14px}.group-head small{white-space:nowrap}
          .group-coverage{height:8px;background:#06131f;border-radius:5px;position:relative;overflow:hidden;margin-top:8px}.group-coverage i{position:absolute;top:0;bottom:0;background:var(--blue);border-radius:4px}
          .group-details{margin-top:8px}.group-details summary{font-size:12px;cursor:pointer}.segments{margin-top:6px;border-top:1px solid rgba(146,180,207,.16)}
          .clip{display:flex;justify-content:space-between;gap:8px;padding:8px;border-radius:8px;color:var(--muted);cursor:pointer}
          .clip:hover,.clip.selected{background:#0c2e48;color:var(--text)}.events{display:grid;gap:10px}
          .event{display:grid;grid-template-columns:44px 1fr auto;align-items:center;gap:12px;padding:13px;cursor:pointer}
          .event ha-icon{color:var(--blue);--mdc-icon-size:25px}.event strong{display:block}.event small{color:var(--muted)}
          details.system{margin-top:18px}.system summary{cursor:pointer;color:var(--muted);font-weight:750;padding:11px 2px;list-style:none}
          .system summary::-webkit-details-marker{display:none}.system summary:before{content:"›";display:inline-block;margin-right:8px;color:var(--blue);transition:.2s}
          .system[open] summary:before{transform:rotate(90deg)}.health{display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:10px}.health-item{padding:12px 14px}
          .health-item small{display:block;color:var(--muted);margin-bottom:4px}.health-item span{text-transform:capitalize;font-weight:800}
          .warning{color:var(--gold)!important}.empty,.loading{padding:36px;text-align:center;color:var(--muted)}.spinner{display:inline-block;width:24px;height:24px;border:3px solid #335068;border-top-color:var(--blue);border-radius:50%;animation:spin 1s linear infinite}
          @keyframes spin{to{transform:rotate(360deg)}}@media(max-width:760px){ha-card{padding:24px 12px 12px}.top{align-items:flex-start;flex-direction:column}
            nav{width:100%}nav a{flex:1;justify-content:center;padding:9px 5px}.playback{grid-template-columns:1fr}.recording-list{max-height:360px}
            .transport{display:grid;grid-template-columns:repeat(3,1fr)}.transport button,.transport .button{padding:9px 6px}.transport .speed-control{grid-column:span 2}
            .camera-grid{grid-template-columns:1fr}.health{grid-template-columns:1fr 1fr}.event{grid-template-columns:38px 1fr}.event button{grid-column:1/-1}}
          .video-shell:fullscreen{width:100vw;height:100vh;aspect-ratio:auto;position:relative}
          .video-shell:fullscreen button{position:absolute;bottom:12px;right:12px}
          .video-shell:not(:fullscreen) button{display:none}
          .playback>section{min-width:0}
          .top .brand{min-width:0;flex-wrap:wrap}
          ${REVIEW_STYLES}
        </style>
        <ha-card>
          <header class="top">
            <div class="brand"><ha-icon icon="mdi:cctv"></ha-icon><div><div class="eyebrow">HouseVoice</div><h1>Security Cameras</h1></div></div>
            <nav>
              ${this.nav("live", "view-grid-outline", "Live")}
              ${this.nav("playback", "play-box-multiple-outline", "Playback")}
              ${this.nav("events", "motion-sensor", "Events")}
            </nav>
          </header>
          <main id="body"></main>
        </ha-card>`;
      this.renderBody();
    }

    nav(mode, icon, title) {
      return `<a class="${this.mode === mode ? "active" : ""}" href="/housevoice-cameras/${mode}">
        <ha-icon icon="mdi:${icon}"></ha-icon>${title}</a>`;
    }

    renderBody() {
      const body = this.shadowRoot?.querySelector("#body");
      if (!body) return;
      this.releaseStreams();
      if (this.loading && !this.cameras.length) {
        body.innerHTML = `<div class="loading"><span class="spinner"></span><p>Discovering NVR cameras…</p></div>`;
        return;
      }
      if (this.mode === "live") body.innerHTML = this.liveTemplate();
      else if (this.mode === "playback") body.innerHTML = this.playbackTemplate();
      else body.innerHTML = this.eventsTemplate();
      this.bind();
      this.updateHealth();
      this.updateStreams();
    }

    liveTemplate() {
      const cards = this.cameras
        .map((camera, index) => {
          const state = this._hass?.states[camera.entity];
          const online = state && state.state !== "unavailable";
          return `<article class="camera-card" data-enlarge="${index}">
            <div class="stream" data-stream="${esc(camera.entity)}">
              ${online ? "" : `<div class="offline"><ha-icon icon="mdi:camera-off-outline"></ha-icon><br>Camera offline</div>`}
            </div>
            <div class="camera-meta"><div class="camera-name">${esc(camera.name)}</div>
              <div class="status ${online ? "online" : "offline-state"}"><i class="dot"></i>${online ? "Live" : "Unavailable"}</div>
            </div></article>`;
        })
        .join("");
      return `${cards ? `<div class="camera-grid">${cards}</div>` : `<div class="empty panel">No NVR cameras are currently available.</div>`}${this.healthTemplate()}`;
    }

    selectorsTemplate() {
      return `<div class="controls">
        <div class="field"><label>Camera</label><select id="camera-select">${this.cameras
          .map((camera, index) => `<option value="${index}" ${index === this.selectedCamera ? "selected" : ""}>${esc(camera.name)}</option>`)
          .join("")}</select></div>
        <div class="field"><label>Recording quality</label><select id="resolution-select">
          <option value="sub" ${this.resolution === "sub" ? "selected" : ""}>Low · most compatible</option>
          <option value="main" ${this.resolution === "main" ? "selected" : ""}>High · H.265 capable</option>
        </select></div>
        <div class="field"><label>Recording date</label><input id="date-select" type="date" value="${esc(
          this.selectedDate
        )}" max="${this.today()}"></div>
        ${
          this.mode === "playback"
            ? `<div class="field"><label>Go to time</label><input id="time-select" type="time" step="60"></div>`
            : ""
        }
        ${
          this.mode === "events"
            ? `<div class="field"><label>Detection type</label><select id="event-type">
              <option value="all">All detections</option>
              ${["Person", "Vehicle", "Animal", "Motion", "Doorbell"].map(
                (type) => `<option value="${type}" ${this.eventType === type ? "selected" : ""}>${type}</option>`
              ).join("")}</select></div>`
            : ""
        }
        <button id="refresh"><ha-icon icon="mdi:refresh"></ha-icon>Refresh</button>
      </div>`;
    }

    playbackTemplate() {
      if (!this.cameras.length) return `<div class="empty panel">No replay-capable NVR cameras were discovered.</div>`;
      const groups = this.groupedRecordings();
      const selectedGroup = this.selectedGroupStart();
      return `${this.selectorsTemplate()}
        <div class="playback">
          <section>
            ${this.reviewTools()}
            <div class="panel player" id="player"></div>
            <div class="panel timeline-wrap">${this.timelineTemplate()}</div>
          </section>
          <aside class="panel recording-list">${this.recordingListTemplate(groups, selectedGroup)}</aside>
        </div>${this.healthTemplate()}`;
    }

    recordingListTemplate(groups = this.groupedRecordings(), selectedGroup = this.selectedGroupStart()) {
      return `<div class="group-toggle" aria-label="Recording interval size">
          <button data-group-size="1800" class="${this.groupSize === 1800 ? "active" : ""}">30 minutes</button>
          <button data-group-size="3600" class="${this.groupSize === 3600 ? "active" : ""}">1 hour</button>
        </div>
        ${
          groups.length
            ? groups
                .map((group) => {
                  const duration = group.end - group.start;
                  const gaps = Math.max(0, duration - group.coverage);
                  return `<article class="recording-group ${
                    group.start === selectedGroup ? "selected" : ""
                  }" data-group="${group.start}" data-group-play="${group.clips[0].index}" data-group-offset="${Math.max(
                    0,
                    group.start - group.clips[0].clip.start
                  )}">
                    <div class="group-head"><strong>${fmtTime(group.start)}–${fmtTime(
                      group.end
                    )}</strong><small>${Math.round(group.coverage / 60)} min recorded${
                      gaps > 2 ? ` · ${Math.round(gaps / 60)} min gaps` : ""
                    }</small></div>
                    <div class="group-coverage" aria-label="${Math.round(
                      (group.coverage / duration) * 100
                    )}% recording coverage">${group.spans
                      .map(
                        (span) =>
                          `<i style="left:${((span[0] - group.start) / duration) * 100}%;width:${
                            ((span[1] - span[0]) / duration) * 100
                          }%"></i>`
                      )
                      .join("")}</div>
                    <details class="group-details"><summary>Show individual recordings</summary>
                      <div class="segments">${group.clips
                        .map(
                          ({ clip, index }) =>
                            `<div class="clip ${
                              index === this.selectedClip ? "selected" : ""
                            }" data-play="${index}"><span>${fmtTime(clip.start)}</span><small>${fmtDuration(
                              clip.duration
                            )}</small></div>`
                        )
                        .join("")}</div>
                    </details>
                  </article>`;
                })
                .join("")
            : `<div class="empty">No recording segments on this date.</div>`
        }`;
    }

    renderPlayer() {
      const player = this.shadowRoot?.querySelector("#player");
      if (!player) return;
      const clip = this.recordings[this.selectedClip];
      player.innerHTML = `${
        `<div class="video-shell">${
          this.loadingVideo
            ? `<div class="video-empty"><span class="spinner"></span></div>`
            : this.url
              ? `<video tabindex="0" aria-label="Recording player" playsinline preload="auto" src="${esc(this.url)}"></video><button id="snapshot-full">Snapshot</button>`
              : `<div class="video-empty"><div><ha-icon icon="mdi:play-circle-outline"></ha-icon><br>Select a recording, interval, or point on the timeline</div></div>`
        }</div>`
      }
        ${
          clip
            ? `<div class="scrubber">
                <input id="playback-scrubber" type="range" min="0" max="${clip.duration}" step="0.1" value="${
                  this.currentPosition
                }" aria-label="Recording playback position">
                <div class="scrubber-meta"><strong id="elapsed">${fmtDuration(
                  this.currentPosition
                )} / ${fmtDuration(clip.duration)}</strong><span>Recording time: <strong id="recording-time">${fmtTime(
                  clip.start + this.currentPosition
                )}</strong></span></div>
                <div id="buffer-state" class="buffer-state"></div>
              </div>`
            : ""
        }
        <div class="transport">
          <button id="previous" title="Previous recording" ${this.selectedClip <= 0 ? "disabled" : ""}><ha-icon icon="mdi:skip-previous"></ha-icon>Previous</button>
          <button id="back10" title="Backward 10 seconds"><ha-icon icon="mdi:rewind-10"></ha-icon>10 sec</button>
          <button id="play-pause" ${!this.url ? "disabled" : ""}><ha-icon icon="mdi:play"></ha-icon>Play</button>
          <button id="forward10" title="Forward 10 seconds"><ha-icon icon="mdi:fast-forward-10"></ha-icon>10 sec</button>
          <button id="forward30" title="Forward 30 seconds"><ha-icon icon="mdi:fast-forward-30"></ha-icon>30 sec</button>
          <button id="next" title="Next recording" ${this.selectedClip < 0 || this.selectedClip >= this.recordings.length - 1 ? "disabled" : ""}>Next<ha-icon icon="mdi:skip-next"></ha-icon></button>
          <label class="button speed-control">Speed <select id="speed" style="width:auto;padding:4px">
            ${this.playbackRates.map((rate) => `<option value="${rate}" ${rate === this.playbackRate ? "selected" : ""}>${rate}×</option>`).join("")}
          </select></label>
          <button id="fullscreen"><ha-icon icon="mdi:fullscreen"></ha-icon>Fullscreen</button>
          <button id="snapshot" ${this.url ? "" : "disabled"}><ha-icon icon="mdi:camera"></ha-icon>Snapshot</button>
          ${this.url ? `<button id="download-current"><ha-icon icon="mdi:download"></ha-icon>Download</button>` : ""}
        </div>
        <div class="message" id="player-message">${esc(this.message)}${clip ? ` · ${fmtTime(clip.start)}–${fmtTime(clip.end)}` : ""}</div>`;
      const video = player.querySelector("video");
      const generation = this.mediaGeneration;
      const active = () => generation === this.mediaGeneration && video?.isConnected;
      if (video) {
        video.muted = this.playMuted;
        video.onclick = () => video.focus({ preventScroll: true });
        if (this.keyboardPlayback) {
          this.keyboardPlayback = false;
          video.focus({ preventScroll: true });
        }
      }
      video?.addEventListener("ended", () => { if (active()) this.autoAdvance(); });
      video?.addEventListener("error", () => { if (active()) this.recoverPlayback(); });
      video?.addEventListener("loadedmetadata", () => {
        video.playbackRate = this.playbackRate;
        this.updateProgress();
        if (this.pendingAutoplay) video.play().catch(() => {});
      });
      video?.addEventListener("timeupdate", () => this.updateProgress());
      video?.addEventListener("play", () => {
        this.pendingAutoplay = true;
        this.updateProgress();
        this.startProgressLoop();
      });
      video?.addEventListener("pause", () => {
        if (!active()) return;
        if (!video.ended) this.pendingAutoplay = false;
        this.updateProgress();
      });
      ["waiting", "stalled"].forEach((type) => video?.addEventListener(type, () => this.setBuffering(true)));
      ["playing", "canplay"].forEach((type) =>
        video?.addEventListener(type, () => {
          this.setBuffering(false);
          if (
            this.message.startsWith("Opening the NVR") ||
            this.message.startsWith("Playback failed after refreshing")
          ) {
            this.message = "";
            this.renderPlayerMessage();
          }
        })
      );
      if (video) {
        video.playbackRate = this.playbackRate;
        if (this.pendingAutoplay) video.play().catch(() => {});
      }
      player.querySelector("#previous")?.addEventListener("click", () => this.play(this.selectedClip - 1, "", false, 0, true));
      player.querySelector("#next")?.addEventListener("click", () => this.play(this.selectedClip + 1, "", false, 0, true));
      player.querySelector("#back10")?.addEventListener("click", () => this.skip(-10));
      player.querySelector("#forward10")?.addEventListener("click", () => this.skip(10));
      player.querySelector("#forward30")?.addEventListener("click", () => this.skip(30));
      player.querySelector("#play-pause")?.addEventListener("click", async () => {
        if (!video) return;
        if (video.paused) await video.play().catch(() => {});
        else video.pause();
        this.updateProgress();
      });
      player.querySelector("#fullscreen")?.addEventListener("click", () => this.fullscreenVideo(video));
      for (const button of player.querySelectorAll("#snapshot, #snapshot-full")) {
        button.onclick = () => this.snapshotPlayback(video);
      }
      const download = player.querySelector("#download-current");
      if (download) download.onclick = () => this.downloadCurrent();
      player.querySelector("#speed")?.addEventListener("change", (event) => {
        const requested = Number(event.target.value);
        if (!this.playbackRates.includes(requested) || !video) return;
        try {
          video.playbackRate = requested;
          if (video.playbackRate !== requested) throw new Error("rate rejected");
          this.playbackRate = requested;
          this.message = "";
          this.setBuffering(false);
          this.renderPlayerMessage();
        } catch {
          event.target.value = String(this.playbackRate);
          this.message = `${requested}× playback is not supported by this browser.`;
          this.renderPlayerMessage();
        }
      });
      const scrubber = player.querySelector("#playback-scrubber");
      const commitScrub = () => {
        if (!scrubber || !this.scrubberDragging) return;
        this.scrubberDragging = false;
        this.seekClipPosition(this.selectedClip, Number(scrubber.value));
      };
      scrubber?.addEventListener("pointerdown", () => {
        this.scrubberDragging = true;
      });
      scrubber?.addEventListener("input", () => {
        this.scrubberDragging = true;
        this.updateProgress(Number(scrubber.value));
      });
      scrubber?.addEventListener("change", commitScrub);
      scrubber?.addEventListener("pointerup", commitScrub);
      scrubber?.addEventListener("pointercancel", () => {
        this.scrubberDragging = false;
        this.updateProgress();
      });
      this.updateProgress();
    }

    renderPlayerMessage() {
      const message = this.shadowRoot?.querySelector("#player-message");
      const clip = this.recordings[this.selectedClip];
      if (message) {
        message.textContent = `${this.message}${clip ? ` · ${fmtTime(clip.start)}–${fmtTime(clip.end)}` : ""}`;
      }
    }

    eventsTemplate() {
      if (!this.cameras.length) return `<div class="empty panel">No replay-capable NVR cameras were discovered.</div>`;
      const visibleEvents = this.events.filter(
        (clip) =>
          this.eventType === "all" ||
          clip.event.replaceAll("_", " ").toLowerCase().includes(this.eventType.toLowerCase()) ||
          (this.eventType === "Animal" && ["dog_cat", "animal"].includes(clip.event.toLowerCase()))
      );
      return `${this.selectorsTemplate()}<p style="color:var(--muted);font-size:13px">Times identify the NVR recording clip; they are not guaranteed to be the exact detection instant.</p><div class="events">${
        visibleEvents.length
          ? visibleEvents
              .map(
                (clip) => `<article class="event" data-event="${esc(clip.id)}">
                  <ha-icon icon="mdi:${EVENT_ICONS[clip.event] || "motion-sensor"}"></ha-icon>
                  <div><strong>${esc(clip.event.replaceAll("_", " "))}</strong>
                    <small>${esc(this.cameras[this.selectedCamera]?.name)} · ${esc(this.selectedDate)} · ${fmtTime(clip.start)}</small></div>
                  <button>Open footage<ha-icon icon="mdi:arrow-right"></ha-icon></button>
                </article>`
              )
              .join("")
          : `<div class="empty panel">${this.loading ? "Loading NVR event metadata…" : "No event-tagged recordings were returned for this date."}</div>`
      }</div>${this.healthTemplate()}`;
    }

    healthTemplate() {
      const hdd = this._hass?.states[this.config.hdd];
      const hddValue = hdd
        ? hdd.attributes?.unit_of_measurement
          ? `${hdd.state} ${hdd.attributes.unit_of_measurement}`
          : fmtBytes(hdd.state)
        : "Unavailable";
      return `<details class="system"><summary>System status & diagnostics</summary><section class="health">
        <div class="health-item"><small>NVR connectivity (from recording switch)</small><span data-nvr-online>Checking</span></div>
        <div class="health-item"><small>Global recording setting</small><span data-state="${esc(this.config.nvrRecord)}">Checking</span></div>
        ${this.cameras
          .map(
            (camera) =>
              `<div class="health-item"><small>${esc(camera.name)} camera</small><span data-state="${esc(camera.entity)}">Checking</span></div>
               ${camera.record ? `<div class="health-item"><small>${esc(camera.name)} recording</small><span data-state="${esc(camera.record)}">Checking</span></div>` : ""}`
          )
          .join("")}
        <div class="health-item"><small>NVR HDD utilization</small><span>${esc(hddValue)}</span></div>
        <div class="health-item"><small>Disk health / capacity / free or used bytes / overwrite</small>Not exposed by Home Assistant</div>
      </section><div data-recording-warning class="timeline-note warning"></div>
      <div class="retention"></div><button id="doorbell-test">Test doorbell preview here</button></details>`;
    }

    bindRecordingList() {
      const list = this.shadowRoot.querySelector(".recording-list");
      list?.querySelectorAll("[data-group-size]").forEach((button) =>
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          this.groupSize = Number(button.dataset.groupSize);
          list.innerHTML = this.recordingListTemplate();
          this.bindRecordingList();
          this.updateSelectedGroup();
        })
      );
      list?.querySelectorAll("[data-group-play]").forEach((node) =>
        node.addEventListener("click", (event) => {
          if (event.target.closest(".group-details")) return;
          this.play(
            Number(node.dataset.groupPlay),
            "",
            false,
            Number(node.dataset.groupOffset) || 0,
            true
          );
        })
      );
      list?.querySelectorAll("[data-play]").forEach((node) =>
        node.addEventListener("click", (event) => {
          event.stopPropagation();
          this.play(Number(node.dataset.play), "", false, 0, true);
        })
      );
    }

    bind() {
      this.shadowRoot.querySelector("#camera-select")?.addEventListener("change", (event) => this.selectCamera(Number(event.target.value)));
      this.shadowRoot.querySelector("#resolution-select")?.addEventListener("change", (event) => this.selectResolution(event.target.value));
      this.shadowRoot.querySelector("#date-select")?.addEventListener("change", (event) => this.selectDate(event.target.value));
      this.shadowRoot.querySelector("#time-select")?.addEventListener("change", (event) => this.seekClock(event.target.value));
      this.shadowRoot.querySelector("#event-type")?.addEventListener("change", (event) => {
        this.eventType = event.target.value;
        this.renderBody();
      });
      this.shadowRoot.querySelector("#refresh")?.addEventListener("click", async () => {
        this.stopVideo();
        this.sync?.stop();
        this.sync = null;
        this.cache.clear();
        this.markerDataKey = null;
        await this.discover();
      });
      this.bindRecordingList();
      this.bindRetention();
      this.shadowRoot.querySelectorAll("[data-event]").forEach((node) =>
        node.addEventListener("click", () => {
          const clip = this.events.find((entry) => entry.id === node.dataset.event);
          if (clip) this.openEvent(clip);
        })
      );
      this.shadowRoot.querySelectorAll("[data-enlarge]").forEach((node) =>
        node.addEventListener("click", () => this.showLiveModal(Number(node.dataset.enlarge)))
      );
      if (this.mode === "playback") {
        this.renderPlayer();
        this.bindReview();
        const requested = this.deepLinkTime();
        if (requested !== null && !this.deepLinkOpened && this.recordings.length && !this.loading && this.syncCount === 1) {
          this.deepLinkOpened = true;
          const index = this.recordings.findIndex((clip) => requested >= clip.start && requested < clip.end);
          if (index >= 0) {
            this.play(index, "", false, requested - this.recordings[index].start, true);
          }
        }
      }
    }

    showLiveModal(index) {
      const camera = this.cameras[index];
      const state = this._hass?.states[camera?.entity];
      if (!state || state.state === "unavailable") return;
      const dialog = document.createElement("dialog");
      dialog.style.cssText = "width:min(96vw,1200px);padding:0;border:1px solid #34516a;border-radius:16px;background:#030b12;color:white";
      const close = document.createElement("button");
      close.textContent = "Close";
      close.style.cssText = "position:absolute;z-index:2;right:12px;top:12px;padding:9px 14px;border-radius:9px;border:0;cursor:pointer";
      const stream = document.createElement("ha-camera-stream");
      stream.style.cssText = "display:block;width:100%;min-height:55vh";
      stream.hass = this._hass;
      stream.stateObj = state;
      stream.controls = true;
      stream.muted = true;
      close.onclick = () => dialog.close();
      const snapshot = Object.assign(document.createElement("button"), { textContent: "Snapshot" });
      snapshot.style.cssText = "position:absolute;z-index:2;left:12px;top:12px;padding:9px";
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      snapshot.onclick = async () => {
        snapshot.disabled = true;
        try { await this.snapshotLive(camera); status.textContent = "Snapshot downloaded."; }
        catch { status.textContent = "The Home Assistant camera image is unavailable. Try again."; }
        finally { snapshot.disabled = false; }
      };
      dialog.onclose = () => { stream.remove(); dialog.remove(); };
      dialog.append(close, snapshot, stream, status);
      this.shadowRoot.append(dialog);
      dialog.showModal();
    }
  }

  Object.assign(HouseVoiceSecurityCameras.prototype, reviewMethods(esc, fmtTime, fmtDuration));
  if (!customElements.get(TAG)) customElements.define(TAG, HouseVoiceSecurityCameras);
})();
