(() => {
  const TAG = "housevoice-security-cameras";
  const ROOT = "media-source://reolink";
  const CACHE_TTL = 120000;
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
      this.cameras = [...this.config.cameras];
      this.recordings = [];
      this.events = [];
      this.selectedCamera = 0;
      this.selectedDate = "";
      this.selectedClip = -1;
      this.eventType = "all";
      this.playbackRate = 1;
      this.requested = new URLSearchParams(location.search);
      if (["sub", "main"].includes(this.requested.get("quality"))) {
        this.resolution = this.requested.get("quality");
      }
      this.loading = false;
      this.message = "";
      this.url = "";
      this.urlResolvedAt = 0;
      this.retryFreshUrl = true;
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
      document.addEventListener("visibilitychange", (this.visibilityHandler = () => this.updateStreams()));
    }

    disconnectedCallback() {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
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
      const value = await this._hass.callWS({
        type: "media_source/browse_media",
        media_content_id: key,
      });
      this.cache.set(key, { at: Date.now(), value });
      if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value);
      return value;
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

    async resolutionNode(stream = this.resolution) {
      const resolutions = await this.cameraResolutions();
      return (
        resolutions.find((item) => String(item.identifier || "").endsWith(`|${stream}`)) ||
        resolutions.find((item) => item.title?.toLowerCase().includes(stream === "main" ? "high" : "low"))
      );
    }

    async loadDates() {
      this.loading = true;
      this.message = "";
      this.renderBody();
      try {
        const resolution = await this.resolutionNode();
        const dateRoot = await this.browse(mediaId(resolution));
        this.dateItems = children(dateRoot).sort(
          (a, b) => this.dateValue(b.title) - this.dateValue(a.title)
        );
        if (!this.selectedDate) this.selectedDate = this.today();
        await this.loadDay();
      } catch (error) {
        this.fail(error);
      }
    }

    async loadDay() {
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
        if (this.mode === "events") await this.loadEvents();
        this.loading = false;
        this.renderBody();
      } catch (error) {
        this.fail(error);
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

    async loadEvents() {
      const groups = await Promise.all(
        this.eventFolders.map(async (folder) => {
          const event = String(folder.title || "").replaceAll(" ", "_");
          const result = await this.browse(mediaId(folder), true);
          return children(result)
            .filter((entry) => entry.can_play)
            .map((entry) => this.toClip(entry, event));
        })
      );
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
      this.selectedCamera = index;
      this.selectedClip = -1;
      this.selectedDate = "";
      this.dateItems = [];
      await this.loadDates();
    }

    async selectResolution(value) {
      if (value === this.resolution) return;
      this.stopVideo();
      this.resolution = value;
      this.selectedClip = -1;
      await this.loadDates();
    }

    async selectDate(value) {
      this.stopVideo();
      this.selectedDate = value;
      this.selectedClip = -1;
      await this.loadDay();
    }

    async play(index, eventId = "", preserveRetry = false) {
      const source = eventId
        ? this.events.find((clip) => clip.id === eventId)
        : this.recordings[index];
      if (!source) return;
      this.selectedClip = this.recordings.findIndex((clip) => clip.id === source.id);
      if (this.selectedClip < 0) {
        const nearest = this.recordings.findIndex(
          (clip) => source.start >= clip.start && source.start < clip.end
        );
        this.selectedClip = nearest;
      }
      this.message = "";
      this.loadingVideo = true;
      this.renderPlayer();
      try {
        const resolved = await this._hass.callWS({
          type: "media_source/resolve_media",
          media_content_id: source.id,
        });
        this.url = this._hass.hassUrl(resolved.url);
        this.urlResolvedAt = Date.now();
        if (!preserveRetry) this.retryFreshUrl = true;
        this.loadingVideo = false;
        this.renderPlayer();
        const video = this.shadowRoot.querySelector("video");
        await video?.play().catch(() => {});
      } catch (error) {
        this.loadingVideo = false;
        this.message = `Playback could not be opened: ${error.message || error}`;
        this.renderPlayer();
      }
    }

    async recoverPlayback() {
      if (this.retryFreshUrl && this.selectedClip >= 0) {
        this.retryFreshUrl = false;
        await this.play(this.selectedClip, "", true);
        return;
      }
      if (this.resolution === "main") {
        const wantedStart = this.recordings[this.selectedClip]?.start || 0;
        this.message = "High-resolution playback is not supported here. Loading low resolution.";
        await this.selectResolution("sub");
        const index = this.recordings.findIndex((clip) => clip.start >= wantedStart);
        if (index >= 0) await this.play(index);
        return;
      }
      this.message = "Playback failed after refreshing the temporary URL.";
      this.renderPlayer();
    }

    seekTimeline(event) {
      const rect = event.currentTarget.getBoundingClientRect();
      const seconds = Math.round(((event.clientX - rect.left) / rect.width) * 86400);
      const index = this.recordings.findIndex((clip) => seconds >= clip.start && seconds < clip.end);
      if (index < 0) {
        this.message = `No recording covers ${fmtTime(seconds)}.`;
        this.renderPlayer();
        return;
      }
      this.play(index);
    }

    seekClock(value) {
      const seconds = clockSeconds(`${value}:00`);
      const index = this.recordings.findIndex((clip) => seconds >= clip.start && seconds < clip.end);
      if (index < 0) {
        this.message = `No recording covers ${fmtTime(seconds)}.`;
        this.renderPlayer();
        return;
      }
      this.play(index);
    }

    skip(seconds) {
      const video = this.shadowRoot.querySelector("video");
      if (!video) return;
      const target = video.currentTime + seconds;
      if (target >= video.duration && seconds > 0 && this.selectedClip < this.recordings.length - 1) {
        const current = this.recordings[this.selectedClip];
        const next = this.recordings[this.selectedClip + 1];
        if (next.start - current.end <= 2) this.play(this.selectedClip + 1);
        else this.message = "The next recording is separated by a gap.";
      } else {
        video.currentTime = Math.max(0, Math.min(video.duration || 0, target));
      }
      this.renderPlayerMessage();
    }

    autoAdvance() {
      const current = this.recordings[this.selectedClip];
      const next = this.recordings[this.selectedClip + 1];
      if (current && next && next.start - current.end <= 2) this.play(this.selectedClip + 1);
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
      const video = this.shadowRoot?.querySelector("video");
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      this.url = "";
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
          ha-card{min-height:calc(100dvh - 72px);box-sizing:border-box;padding:clamp(14px,2vw,28px);
            border:0;border-radius:0;background:radial-gradient(circle at 90% 0,rgba(57,174,255,.15),transparent 34%),var(--navy);color:var(--text)}
          *{box-sizing:border-box}.top{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-bottom:20px}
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
          .controls{display:flex;flex-wrap:wrap;gap:9px;align-items:end;margin-bottom:14px}.field{display:grid;gap:5px;min-width:150px;flex:1}
          label{color:var(--muted);font-size:12px;font-weight:700}select,input,button{font:inherit}
          select,input[type=date]{width:100%;padding:10px 12px;color:var(--text);background:#06131f;border:1px solid rgba(146,180,207,.3);border-radius:10px}
          button,.button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:9px 12px;border:1px solid rgba(57,174,255,.4);
            border-radius:10px;background:#0b2b45;color:var(--text);font-weight:750;cursor:pointer;text-decoration:none}
          button:hover,.button:hover{border-color:var(--blue)}button:disabled{opacity:.4;cursor:default}
          .playback{display:grid;grid-template-columns:minmax(0,1fr) minmax(250px,330px);gap:16px}.player{padding:14px}
          video{width:100%;max-height:62vh;background:#02070b;border-radius:12px;display:block}.video-empty{aspect-ratio:16/9;background:#02070b;border-radius:12px;display:grid;place-items:center;color:var(--muted)}
          .transport{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.message{min-height:22px;color:var(--gold);font-size:13px;margin-top:8px}
          .timeline-wrap{padding:14px}.timeline{height:66px;position:relative;background:#06131f;border-radius:10px;overflow:hidden;cursor:crosshair}
          .coverage{position:absolute;top:16px;height:30px;background:linear-gradient(90deg,#168be0,#39aeff);min-width:2px;border-radius:3px}
          .ticks{display:flex;justify-content:space-between;color:var(--muted);font-size:10px;margin-top:5px}
          .clips{max-height:56vh;overflow:auto;padding:12px}.clip{display:flex;justify-content:space-between;gap:8px;padding:10px;border-radius:10px;color:var(--muted);cursor:pointer}
          .clip:hover,.clip.selected{background:#173750;color:var(--text)}.events{display:grid;gap:10px}
          .event{display:grid;grid-template-columns:44px 1fr auto;align-items:center;gap:12px;padding:13px;cursor:pointer}
          .event ha-icon{color:var(--blue);--mdc-icon-size:25px}.event strong{display:block}.event small{color:var(--muted)}
          details.system{margin-top:18px}.system summary{cursor:pointer;color:var(--muted);font-weight:750;padding:11px 2px;list-style:none}
          .system summary::-webkit-details-marker{display:none}.system summary:before{content:"›";display:inline-block;margin-right:8px;color:var(--blue);transition:.2s}
          .system[open] summary:before{transform:rotate(90deg)}.health{display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:10px}.health-item{padding:12px 14px}
          .health-item small{display:block;color:var(--muted);margin-bottom:4px}.health-item span{text-transform:capitalize;font-weight:800}
          .warning{color:var(--gold)!important}.empty,.loading{padding:36px;text-align:center;color:var(--muted)}.spinner{display:inline-block;width:24px;height:24px;border:3px solid #335068;border-top-color:var(--blue);border-radius:50%;animation:spin 1s linear infinite}
          @keyframes spin{to{transform:rotate(360deg)}}@media(max-width:760px){ha-card{padding:12px}.top{align-items:flex-start;flex-direction:column}
            nav{width:100%}nav a{flex:1;justify-content:center;padding:9px 5px}.playback{grid-template-columns:1fr}.clips{max-height:260px}
            .camera-grid{grid-template-columns:1fr}.health{grid-template-columns:1fr 1fr}.event{grid-template-columns:38px 1fr}.event button{grid-column:1/-1}}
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
      return `${this.selectorsTemplate()}
        <div class="playback">
          <section>
            <div class="panel player" id="player"></div>
            <div class="panel timeline-wrap">
              <div class="timeline" id="timeline">${this.recordings
                .map(
                  (clip) =>
                    `<i class="coverage" style="left:${(clip.start / 86400) * 100}%;width:${Math.max(
                      0.08,
                      (clip.duration / 86400) * 100
                    )}%"></i>`
                )
                .join("")}</div>
              <div class="ticks"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>12 AM</span></div>
            </div>
          </section>
          <aside class="panel clips">${this.recordings.length ? this.recordings
            .map(
              (clip, index) =>
                `<div class="clip ${index === this.selectedClip ? "selected" : ""}" data-play="${index}">
                  <span>${fmtTime(clip.start)}</span><small>${Math.round(clip.duration / 60)} min</small></div>`
            )
            .join("") : `<div class="empty">No recording segments on this date.</div>`}</aside>
        </div>${this.healthTemplate()}`;
    }

    renderPlayer() {
      const player = this.shadowRoot?.querySelector("#player");
      if (!player) return;
      const clip = this.recordings[this.selectedClip];
      player.innerHTML = `${
        this.loadingVideo
          ? `<div class="video-empty"><span class="spinner"></span></div>`
          : this.url
            ? `<video controls playsinline ${this.resolution === "sub" ? 'autoplay' : ""} src="${esc(this.url)}"></video>`
            : `<div class="video-empty"><div><ha-icon icon="mdi:play-circle-outline"></ha-icon><br>Select a recording or a point on the timeline</div></div>`
      }
        <div class="transport">
          <button id="previous" ${this.selectedClip <= 0 ? "disabled" : ""}><ha-icon icon="mdi:skip-previous"></ha-icon>Previous</button>
          <button id="back10"><ha-icon icon="mdi:rewind-10"></ha-icon>10 sec</button>
          <button id="forward10"><ha-icon icon="mdi:fast-forward-10"></ha-icon>10 sec</button>
          <button id="next" ${this.selectedClip < 0 || this.selectedClip >= this.recordings.length - 1 ? "disabled" : ""}>Next<ha-icon icon="mdi:skip-next"></ha-icon></button>
          <label class="button">Speed <select id="speed" style="width:auto;padding:4px">
            ${[0.5, 1, 1.5, 2].map((rate) => `<option value="${rate}" ${rate === this.playbackRate ? "selected" : ""}>${rate}×</option>`).join("")}
          </select></label>
          <button id="fullscreen"><ha-icon icon="mdi:fullscreen"></ha-icon>Fullscreen</button>
          ${this.url ? `<a class="button" href="${esc(this.url)}" download><ha-icon icon="mdi:download"></ha-icon>Download</a>` : ""}
        </div>
        <div class="message" id="player-message">${esc(this.message)}${clip ? ` · ${fmtTime(clip.start)}–${fmtTime(clip.end)}` : ""}</div>`;
      const video = player.querySelector("video");
      video?.addEventListener("ended", () => this.autoAdvance());
      video?.addEventListener("error", () => this.recoverPlayback());
      if (video) video.playbackRate = this.playbackRate;
      player.querySelector("#previous")?.addEventListener("click", () => this.play(this.selectedClip - 1));
      player.querySelector("#next")?.addEventListener("click", () => this.play(this.selectedClip + 1));
      player.querySelector("#back10")?.addEventListener("click", () => this.skip(-10));
      player.querySelector("#forward10")?.addEventListener("click", () => this.skip(10));
      player.querySelector("#fullscreen")?.addEventListener("click", () => video?.requestFullscreen?.());
      player.querySelector("#speed")?.addEventListener("change", (event) => {
        this.playbackRate = Number(event.target.value);
        if (video) video.playbackRate = this.playbackRate;
      });
    }

    renderPlayerMessage() {
      const message = this.shadowRoot?.querySelector("#player-message");
      if (message) message.textContent = this.message;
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
      const hddWarning = Number(hdd?.state) >= 90;
      return `<details class="system"><summary>System status & diagnostics</summary><section class="health">
        <div class="health-item"><small>NVR connectivity & recording</small><span data-state="${esc(this.config.nvrRecord)}">Checking</span></div>
        ${this.cameras
          .map(
            (camera) =>
              `<div class="health-item"><small>${esc(camera.name)} camera</small><span data-state="${esc(camera.entity)}">Checking</span></div>
               ${camera.record ? `<div class="health-item"><small>${esc(camera.name)} recording</small><span data-state="${esc(camera.record)}">Checking</span></div>` : ""}`
          )
          .join("")}
        <div class="health-item"><small>NVR HDD storage used</small><span class="${hddWarning ? "warning" : ""}">${esc(hddValue)}</span></div>
      </section></details>`;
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
        this.cache.clear();
        await this.discover();
      });
      this.shadowRoot.querySelector("#timeline")?.addEventListener("click", (event) => this.seekTimeline(event));
      this.shadowRoot.querySelectorAll("[data-play]").forEach((node) =>
        node.addEventListener("click", () => this.play(Number(node.dataset.play)))
      );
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
        const params = new URLSearchParams(location.search);
        const requested = Number(params.get("time"));
        if (Number.isFinite(requested) && requested >= 0) {
          const index = this.recordings.findIndex((clip) => requested >= clip.start && requested < clip.end);
          if (index >= 0) this.play(index);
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
      dialog.onclose = () => dialog.remove();
      dialog.append(close, stream);
      this.shadowRoot.append(dialog);
      dialog.showModal();
    }
  }

  if (!customElements.get(TAG)) customElements.define(TAG, HouseVoiceSecurityCameras);
})();
