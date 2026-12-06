// HouseVoice Garage Remote. Phase 1 is deliberately read-only.
export const ENTITY = Object.freeze({
  contact: "binary_sensor.housevoice_garage_door_contact",
  raw: "sensor.garage_zooz_s2_multi_relay_unknown_notification_0x00",
  node: "sensor.garage_zooz_s2_multi_relay_node_status",
  r2: "switch.garage_zooz_s2_multi_relay_2",
  camera: "camera.garage_fluent",
  classification: "sensor.housevoice_garage_detector_classification",
  confidence: "sensor.housevoice_garage_detector_confidence",
  worker: "binary_sensor.housevoice_garage_detector_worker_availability",
  capture: "sensor.housevoice_garage_detector_last_successful_capture",
});

export const MAX_CAPTURE_AGE = 90_000;
const invalid = (v) => !v || ["unknown", "unavailable", "none"].includes(v.toLowerCase());
const read = (states, key) => states[ENTITY[key]]?.state?.trim() || "";
const reported = (value) => value || "Unknown";

export function garageModel(states = {}, validated = false, now = Date.now()) {
  const contact = read(states, "contact");
  const raw = read(states, "raw");
  const validation = validated === true;
  const position = validation && contact === "off" ? "closed" :
    validation && contact === "on" ? "open" : "unknown";
  const node = read(states, "node");
  const worker = read(states, "worker");
  const classification = read(states, "classification");
  const detector = classification.toLowerCase() === "closed" ? "closed" :
    classification.toLowerCase() === "not closed" ? "open" : "unknown";
  const capture = read(states, "capture");
  const age = now - Date.parse(capture);
  const stale = !Number.isFinite(age) || age < -10_000 || age > MAX_CAPTURE_AGE;
  const experimental = worker === "on" && !stale ? detector : "unknown";
  const confidence = read(states, "confidence");
  const percent = Number(confidence);
  const score = confidence && Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? `${Math.round(percent * 10) / 10}%` : "";
  const nodeStatus = node === "alive" ? "Online" : node === "dead" ? "Offline" :
    node === "asleep" || node === "sleeping" ? "Asleep" :
    invalid(node) ? "Unknown" : "Not confirmed";
  return {
    position, validation,
    doorLabel: position === "closed" ? "Closed" :
      position === "open" ? "Not fully closed" : validation ? "Unknown" : "Unverified",
    operation: position === "closed" ? "Open garage" :
      position === "open" ? "Garage control" : "Control unavailable",
    doorDetail: !validation ? "Physical contact validation pending" : position === "unknown"
      ? "Physical contact is not reporting" : "Verified physical contact",
    worker, capture, stale, nodeStatus, experimental,
    cameraStatus: worker === "off" ? "Worker offline" : worker !== "on" ? "Worker unknown" :
      stale ? "Capture stale" : experimental === "closed" ? "Closed estimate" :
      experimental === "open" ? "Not closed estimate" : "Unknown",
    cameraDetail: experimental !== "unknown" && score ? `Experimental · ${score} match` :
      worker === "on" ? "Experimental · Worker online" : "Experimental only",
    disagreement: position !== "unknown" && experimental !== "unknown" && position !== experimental,
    diagnostics: {
      raw: reported(raw), contact: reported(contact),
      changed: states[ENTITY.contact]?.last_changed || "",
      node: reported(node), r2: reported(read(states, "r2")),
      classification: reported(classification), confidence: score || "Unknown",
    },
  };
}

const drawings = {
  mark: '<path d="M3 11 12 3l9 8v9h-7v-5h-4v5H3z"/><path d="M8 11h1m6 0h1"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  camera: '<rect x="3" y="5" width="16" height="14" rx="3"/><path d="m19 10 3-2v8l-3-2"/><circle cx="10" cy="12" r="2"/>',
  expand: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M20 12a8 8 0 0 0-14-5m-2 5a8 8 0 0 0 14 5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  radio: '<path d="M3 9a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0m-9 3a5 5 0 0 1 6 0"/><circle cx="12" cy="19" r="1"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
};
const icon = (name) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${drawings[name]}</svg>`;

const illustration = `<svg class="garage" viewBox="0 0 290 132" fill="none" aria-hidden="true">
  <path d="M18 119h254M32 125h226" class="ground"/>
  <path d="M47 115V52l98-38 98 38v63" class="building"/>
  <path d="M37 54 145 12l108 42" class="roof"/>
  <path d="M103 38h84M55 57h180" class="detail"/>
  <path d="M76 115V60h138v55" class="frame"/>
  <path d="M85 114V68h120v46z" class="opening"/>
  <path class="door" d="M86 69h118v44H86z"/>
  <path class="slats" d="M87 80h116m-116 11h116m-116 11h116"/>
  <path class="raised" d="M86 69h118v11H86z"/>
  <path class="bay" d="m108 86-14 28m88-28 14 28m-83-20h64m-72 9h80"/>
  <path d="M61 71v9m168-9v9" class="lamps"/>
  <circle cx="145" cy="48" r="3" class="lamp"/>
  <g class="question"><circle cx="145" cy="92" r="13"/><path d="M142 88c0-4 7-4 7 0 0 3-4 2-4 5m0 4v.2"/></g>
</svg>`;

const details = [
  ["raw", "Raw SW1 contact"], ["contact", "Normalized contact"], ["validated", "Contact validation"],
  ["changed", "Last contact change"], ["node", "Zooz node"], ["r2", "R2 reported state"],
  ["classification", "Camera classification"], ["confidence", "Camera confidence"],
  ["capture", "Last successful capture"], ["worker", "Detector worker"],
];

const styles = `
  :host{display:block;color:#f4f8fb;color-scheme:dark;--navy:#071927;--card:#10283d;--ink:#f4f8fb;--muted:#a9c4d8;--cyan:#53c8ff;--line:#27455c;--good:#68e5a0;--open:#ffad70;--warn:#ffd383;--neutral:#a9bccb;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  *,*::before,*::after{box-sizing:border-box}
  [hidden]{display:none!important}
  a{color:var(--cyan);text-underline-offset:3px}
  a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--cyan);outline-offset:3px}
  button,summary,a{touch-action:manipulation}
  button{font:inherit}
  svg{display:block;width:20px;height:20px;flex:none}
  .surface{min-height:calc(100svh - var(--header-height,0px));background:var(--navy);padding:max(14px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left))}
  .wrap{max-width:1060px;margin:auto}
  header{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .brand{display:inline-flex;align-items:center;gap:8px;color:var(--ink);text-decoration:none;min-height:36px;font-size:11px;font-weight:800;letter-spacing:.19em;text-transform:uppercase}
  .brand span:first-child{display:grid;place-items:center;width:28px;height:28px;color:var(--cyan);border:1px solid #315877;border-radius:9px;background:#10283d}
  .brand svg{width:16px;height:16px}
  .tag{color:var(--muted);font-size:10px;font-weight:750;letter-spacing:.11em;text-transform:uppercase;white-space:nowrap}
  h1{font-size:clamp(28px,7.6vw,42px);letter-spacing:-.045em;line-height:1.07;margin:5px 0 12px;font-weight:740}
  h2,p{margin:0}
  .layout,.primary,.monitor{display:grid;gap:10px;min-width:0;align-content:start}
  .card{min-width:0;background:var(--card);border:1px solid var(--line);border-radius:17px;box-shadow:0 5px 16px #020a113d}
  .door-card{text-align:center;padding:7px 12px 11px;--tone:var(--neutral)}
  .door-card[data-position=closed]{--tone:var(--good)}
  .door-card[data-position=open]{--tone:var(--open)}
  .garage{width:min(100%,260px);height:auto;margin:0 auto -1px;overflow:visible}
  .ground{stroke:#42627b;stroke-width:1.4;stroke-linecap:round;opacity:.62}
  .building{fill:#0b2031;stroke:#436682;stroke-width:2;stroke-linejoin:round}
  .roof,.frame{stroke:#7296ac;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
  .detail{stroke:#30506a;stroke-width:1.3;stroke-linecap:round}
  .opening{fill:#071522}
  .door,.raised{fill:var(--tone);fill-opacity:.27;stroke:var(--tone);stroke-width:1.4}
  .slats,.bay{stroke:var(--tone);stroke-opacity:.55;stroke-width:1.1}
  .lamps,.lamp{stroke:var(--tone);fill:var(--tone);stroke-width:2;stroke-linecap:round}
  .raised,.bay,.question{display:none}
  [data-position=open] :is(.door,.slats){display:none}
  [data-position=open] :is(.raised,.bay){display:inline}
  [data-position=unknown] .question{display:inline;fill:#142b3d;stroke:var(--tone);stroke-width:1.7;stroke-linecap:round}
  .eyebrow{color:var(--muted);font-size:10px;letter-spacing:.15em;text-transform:uppercase;font-weight:800}
  .door-value{font-size:clamp(23px,6.2vw,33px);line-height:1.08;margin:4px 0;color:var(--tone);letter-spacing:-.025em}
  .door-detail,.op-note{font-size:12px;color:var(--muted);line-height:1.25}
  .operation{text-align:center}
  .operation button{display:flex;align-items:center;justify-content:center;gap:10px;min-height:51px;width:100%;border-radius:15px;color:#c8dce9;background:#142e44;border:1px solid #3a5871;text-transform:uppercase;letter-spacing:.075em;font-size:13px;font-weight:800;cursor:not-allowed;opacity:1}
  .operation button svg{color:#87a9c0;width:17px;height:17px}
  .op-note{margin-top:5px;color:var(--warn)}
  .viewer{overflow:hidden;position:relative}
  .viewer:fullscreen,.viewer.expanded{display:flex;flex-direction:column;justify-content:center;background:#030d16;border-radius:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
  .viewer.expanded:not(:fullscreen){position:fixed;z-index:100;inset:0}
  .viewer:fullscreen .picture,.viewer.expanded .picture{flex:1;aspect-ratio:auto;display:grid;place-items:center;min-height:0}
  .viewer:fullscreen .media,.viewer.expanded .media{width:min(100%,calc((100dvh - 66px)*16/9));height:auto;aspect-ratio:16/9}
  .viewer:fullscreen .camera-bar,.viewer.expanded .camera-bar{flex:none}
  .picture{background:#040e17;aspect-ratio:16/9;position:relative;overflow:hidden}
  .media{width:100%;height:100%;position:relative}
  .media ha-camera-stream{display:block;width:100%;height:100%;--video-fit:contain;object-fit:contain}
  .camera-message{position:absolute;inset:0;display:grid;align-content:center;justify-items:center;gap:8px;color:var(--muted);font-size:13px;text-align:center;pointer-events:none}
  .camera-message svg{width:27px;height:27px;color:#6e91ab}
  .picture-action{position:absolute;inset:0;border:0;background:transparent;color:transparent;cursor:zoom-in;width:100%;height:100%}
  .picture-action:focus-visible{outline-offset:-4px}
  .camera-bar{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:0 4px 0 11px;min-height:44px}
  .cam-title{display:flex;align-items:center;gap:7px;min-width:0;font-size:13px;font-weight:700}
  .cam-title svg{width:16px;height:16px;color:var(--cyan)}
  .video-badge{font-size:9px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);background:#091e30;border-radius:5px;padding:3px 5px;white-space:nowrap}
  .video-badge[data-kind=live]{color:var(--good)}
  .cam-actions{display:flex;flex:none}
  .cam-actions button{display:grid;place-items:center;width:44px;height:44px;border:0;background:none;color:var(--cyan);border-radius:10px;cursor:pointer}
  .cam-actions button:hover,.cam-actions button:focus-visible{background:#ffffff0c}
  .cam-actions svg{width:17px;height:17px}
  .indicators{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:8px}
  .indicator{display:grid;grid-template-columns:15px minmax(0,1fr);column-gap:6px;padding:8px}
  .indicator svg{width:15px;height:15px;color:var(--muted);grid-row:span 3;margin-top:1px}
  .indicator strong{font-size:12px;line-height:1.2;overflow-wrap:anywhere}
  .indicator small{font-size:10px;color:var(--muted);line-height:1.15;margin-top:2px}
  .indicator .eyebrow{font-size:9px;letter-spacing:.09em;margin-bottom:3px}
  .indicator[data-kind=good] strong{color:var(--good)}
  .indicator[data-kind=warn] strong{color:var(--warn)}
  .warning{border:1px solid #866336;background:#362a20;color:var(--warn);border-radius:12px;padding:9px 12px;font-size:12px}
  details{margin-top:1px}
  summary{min-height:44px;display:flex;align-items:center;gap:8px;padding:0 11px;cursor:pointer;list-style:none;font-size:12px;font-weight:700;color:var(--muted)}
  summary::-webkit-details-marker{display:none}
  summary svg{width:15px;height:15px;margin-left:auto}
  details[open] summary svg{transform:rotate(180deg)}
  dl{display:grid;grid-template-columns:1fr minmax(0,1fr);margin:0;padding:0 11px;font-size:12px}
  dt,dd{padding:5px 0;border-bottom:1px solid #294255}
  dt{color:var(--muted);padding-right:6px}
  dd{margin:0;text-align:right;overflow-wrap:anywhere}
  .links{display:flex;flex-wrap:wrap;gap:4px 16px;padding:0 11px}
  .links a{min-height:44px;display:inline-flex;align-items:center;font-size:12px}
  @media (min-width:840px) and (min-height:550px){
    .surface{padding:22px max(24px,env(safe-area-inset-right)) 26px max(24px,env(safe-area-inset-left))}
    h1{margin:5px 0 18px}
    .layout{grid-template-columns:minmax(280px,.82fr) minmax(0,1.18fr);gap:16px}
    .primary,.monitor{gap:12px}
    .door-card{padding:20px 16px 22px}.garage{width:min(100%,330px)}
    .operation button{min-height:58px}
    .indicator{padding:10px}.indicator strong{font-size:14px}
  }
  @media (max-width:839px){.surface{min-height:100svh}}
  @media (max-width:839px) and (orientation:landscape), (max-height:549px) and (orientation:landscape){
    .layout{grid-template-columns:minmax(210px,.9fr) minmax(0,1.1fr)}
    .garage{width:min(100%,225px)}
  }
  @media (max-width:389px) and (orientation:portrait){.garage{width:230px}.surface{padding-top:max(9px,env(safe-area-inset-top))}}
`;

const markup = `<style>${styles}</style>
<main class="surface"><div class="wrap">
  <header><a class="brand" href="/home" aria-label="HouseVoice · Home Assistant home"><span>${icon("mark")}</span><span>HouseVoice</span></a><span class="tag">Status only</span></header>
  <h1>Garage Remote</h1>
  <div class="layout">
    <div class="primary">
      <section class="door-card card" data-position="unknown" aria-label="Overhead garage door">
        ${illustration}
        <p class="eyebrow">Overhead garage door</p>
        <h2 class="door-value" id="door" aria-live="polite">Unverified</h2>
        <p class="door-detail" id="door-detail">Physical contact validation pending</p>
      </section>
      <div class="operation">
        <button type="button" id="operation" disabled aria-describedby="safety">${icon("lock")}<span id="operation-label">Control unavailable</span></button>
        <p id="safety" class="op-note">Control pending safety validation</p>
      </div>
      <p class="warning" id="warning" role="status" hidden>Physical contact and the experimental camera estimate disagree. Check live video.</p>
    </div>
    <div class="monitor">
      <section class="viewer card" aria-label="Live garage camera">
        <div class="picture">
          <div class="media"></div>
          <div class="camera-message" role="status">${icon("camera")}<span id="video-message">Connecting to garage camera…</span></div>
          <button class="picture-action" id="enlarge" type="button" aria-label="Enlarge live garage video"></button>
        </div>
        <div class="camera-bar">
          <div class="cam-title">${icon("camera")}<span>Garage camera</span><span class="video-badge" id="video-badge">Fluent</span></div>
          <div class="cam-actions">
            <button id="reconnect" type="button" aria-label="Reconnect garage camera" title="Reconnect">${icon("refresh")}</button>
            <button id="fullscreen" type="button" aria-label="Fullscreen garage video" title="Fullscreen">${icon("expand")}</button>
            <button id="restore" type="button" aria-label="Close enlarged video" title="Close enlarged video" hidden>${icon("close")}</button>
          </div>
        </div>
      </section>
      <div class="indicators">
        <div class="indicator card" id="detector-indicator">${icon("camera")}<span class="eyebrow">Camera estimate</span><strong id="camera-status">Worker unknown</strong><small id="camera-detail">Experimental only</small></div>
        <div class="indicator card" id="node-indicator">${icon("radio")}<span class="eyebrow">Controller</span><strong id="node-status">Unknown</strong><small>Zooz ZEN16</small></div>
      </div>
      <details class="card"><summary>Diagnostics ${icon("chevron")}</summary>
        <dl>${details.map(([key, name]) => `<dt>${name}</dt><dd id="diag-${key}">—</dd>`).join("")}</dl>
        <div class="links"><a href="/garage-calibration/home">Garage calibration</a><a href="/housevoice-cameras/playback">Camera playback</a></div>
      </details>
    </div>
  </div>
</div></main>`;

const dateLabel = (value, locale) => {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat(locale || undefined, {dateStyle:"medium", timeStyle:"short"}).format(timestamp) : "Unknown";
};

function findVideo(root) {
  if (!root) return undefined;
  if (root.localName === "video") return root;
  return root.querySelector?.("video") ?? Array.from(root.querySelectorAll?.("*") || [])
    .map((element) => findVideo(element.shadowRoot)).find(Boolean);
}

function playing(video) {
  return !!(video?.videoWidth && video.readyState >= 2 && !video.paused && !video.ended);
}

if (globalThis.HTMLElement && globalThis.customElements && !customElements.get("housevoice-garage-remote")) {
  class HouseVoiceGarageRemote extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({mode:"open"}).innerHTML = markup;
      this.config = {contact_validated:false};
      this.$ = (id) => this.shadowRoot.getElementById(id);
      this.media = this.shadowRoot.querySelector(".media");
      this.viewer = this.shadowRoot.querySelector(".viewer");
      this.routeLifecycle = () => this.updateCamera();
      this.showPage = () => { this.pageHidden = false; this.updateCamera(); };
      this.hidePage = () => { this.pageHidden = true; this.releaseStream(); };
      this.$("reconnect").onclick = () => { this.releaseStream(); this.updateCamera(); };
      this.$("enlarge").onclick = (event) => this.expand(event.currentTarget);
      this.$("fullscreen").onclick = (event) => this.fullscreen(event.currentTarget);
      this.$("restore").onclick = () => this.restore();
      this.viewer.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && this.viewer.classList.contains("expanded")) this.restore();
        if (event.key === "Tab" && this.viewer.classList.contains("expanded")) {
          const first = this.$("reconnect"), last = this.$("restore");
          if (event.shiftKey && this.shadowRoot.activeElement === first) {
            event.preventDefault(); last.focus();
          } else if (!event.shiftKey && this.shadowRoot.activeElement === last) {
            event.preventDefault(); first.focus();
          }
        }
      });
    }

    setConfig(config) {
      this.config = {contact_validated:config?.contact_validated === true};
      this.updateStatus();
    }

    set hass(value) {
      this._hass = value;
      this.updateStatus();
      this.updateCamera();
    }

    getCardSize() { return 8; }

    connectedCallback() {
      this.pageHidden = false;
      // HA can keep the card connected briefly during client-side navigation.
      this.inDashboard = /^\/garage-remote(?:\/|$)/.test(location.pathname);
      document.addEventListener("visibilitychange", this.routeLifecycle);
      window.addEventListener("location-changed", this.routeLifecycle);
      window.addEventListener("popstate", this.routeLifecycle);
      window.addEventListener("pagehide", this.hidePage);
      window.addEventListener("pageshow", this.showPage);
      this.timer = window.setInterval(() => this.tick(), 750);
      this.updateStatus();
      this.updateCamera();
    }

    disconnectedCallback() {
      window.clearInterval(this.timer);
      document.removeEventListener("visibilitychange", this.routeLifecycle);
      window.removeEventListener("location-changed", this.routeLifecycle);
      window.removeEventListener("popstate", this.routeLifecycle);
      window.removeEventListener("pagehide", this.hidePage);
      window.removeEventListener("pageshow", this.showPage);
      this.restore(false);
      this.releaseStream();
    }

    setText(id, value) {
      const element = this.$(id);
      if (element.textContent !== value) element.textContent = value;
    }

    updateStatus() {
      const status = garageModel(this._hass?.states, this.config.contact_validated);
      this.shadowRoot.querySelector(".door-card").dataset.position = status.position;
      this.setText("door", status.doorLabel);
      this.setText("door-detail", status.doorDetail);
      this.setText("operation-label", status.operation);
      this.setText("camera-status", status.cameraStatus);
      this.setText("camera-detail", status.cameraDetail);
      this.setText("node-status", status.nodeStatus);
      this.$("node-indicator").dataset.kind = status.nodeStatus === "Online" ? "good" :
        status.nodeStatus === "Offline" ? "warn" : "neutral";
      this.$("detector-indicator").dataset.kind =
        status.worker !== "on" || status.stale ? "warn" : "neutral";
      this.$("warning").hidden = !status.disagreement;
      const locale = this._hass?.locale?.language;
      const values = {...status.diagnostics,
        changed: dateLabel(status.diagnostics.changed, locale),
        capture: dateLabel(status.capture, locale),
        validated: status.validation ? "Validated" : "Pending",
        worker: status.worker === "on" ? "Available" : status.worker === "off" ? "Offline" : "Unknown",
      };
      for (const [key, value] of Object.entries(values)) this.setText(`diag-${key}`, value);
    }

    active() {
      return this.isConnected && !this.pageHidden && document.visibilityState === "visible" &&
        (!this.inDashboard || /^\/garage-remote(?:\/|$)/.test(location.pathname));
    }

    releaseStream() {
      this.stream?.remove();
      this.stream = null;
      this.streamState = null;
      this.startedAt = 0;
      this.lastPlayingAt = 0;
    }

    updateCamera() {
      if (!this.active()) {
        this.restore(false);
        this.releaseStream();
        return;
      }
      const state = this._hass?.states?.[ENTITY.camera];
      if (invalid(state?.state)) {
        this.releaseStream();
        this.videoStatus(this._hass ? "offline" : "loading");
        return;
      }
      if (this.stream) {
        if (this.stream.hass !== this._hass) this.stream.hass = this._hass;
        if (this.streamState !== state) this.stream.stateObj = state;
        this.streamState = state;
        return;
      }
      const stream = document.createElement("ha-camera-stream");
      stream.hass = this._hass;
      stream.stateObj = state;
      stream.controls = false;
      stream.muted = true;
      stream.setAttribute("muted", "");
      this.stream = stream;
      this.streamState = state;
      this.startedAt = Date.now();
      this.videoStatus("loading");
      this.media.append(stream);
    }

    tick() {
      this.updateStatus();
      this.updateCamera();
      if (!this.stream) return;
      const now = Date.now();
      if (playing(findVideo(this.stream.shadowRoot))) {
        this.lastPlayingAt = now;
        this.videoStatus("live");
      } else if (now - (this.lastPlayingAt || this.startedAt) > 12_000) {
        this.videoStatus("retry");
      } else if (this.lastPlayingAt && now - this.lastPlayingAt > 1800) {
        this.videoStatus("loading");
      }
    }

    videoStatus(kind) {
      const labels = {
        loading:["Fluent", "Connecting to garage camera…"],
        live:["Live · Fluent", ""],
        offline:["Offline", "Garage camera unavailable"],
        retry:["No video", "No live video yet. Tap reconnect to retry."],
      };
      const [badge, message] = labels[kind];
      this.setText("video-badge", badge);
      this.$("video-badge").dataset.kind = kind;
      this.setText("video-message", message);
      this.shadowRoot.querySelector(".camera-message").hidden = !message;
    }

    expand(origin) {
      this.expandOrigin = origin;
      this.viewer.classList.add("expanded");
      this.$("enlarge").hidden = true;
      this.$("restore").hidden = false;
      this.$("restore").focus();
    }

    async fullscreen(origin) {
      if (this.shadowRoot.fullscreenElement === this.viewer || document.fullscreenElement === this.viewer) {
        await document.exitFullscreen().catch(() => {});
        return;
      }
      if (this.viewer.requestFullscreen) {
        try { await this.viewer.requestFullscreen(); return; } catch { /* iPhone fallback below. */ }
      }
      const video = findVideo(this.stream?.shadowRoot);
      if (video?.webkitEnterFullscreen) {
        try { video.webkitEnterFullscreen(); return; } catch { /* May not be ready. */ }
      }
      this.expand(origin);
    }

    restore(focus = true) {
      if (!this.viewer.classList.contains("expanded")) return;
      this.viewer.classList.remove("expanded");
      this.$("enlarge").hidden = false;
      this.$("restore").hidden = true;
      if (focus) this.expandOrigin?.focus();
      this.expandOrigin = null;
    }
  }

  customElements.define("housevoice-garage-remote", HouseVoiceGarageRemote);
}
