const AUTOMATION = "automation.housevoice_doorbell_preview";
const CAMERA = "camera.front_door_fluent_2";
const PREVIEW_AGE = 8000;
const DISPLAY = {
  parents: { path: /^\/parents-room(?:-browser)?(?:\/|$)/, suffix: "a2fc97a76", music: "media_player.parents_room_media_player" },
  cora: { path: /^\/(?:kids-rooms(?:\/home)?\/?$|cora-room-browser(?:\/|$))/, suffix: "c958413a0", music: "media_player.cora_s_room_display_media_player" },
  graham: { path: /^\/(?:kids-rooms\/grahams-room(?:\/|$)|graham-s-room(?:\/|$))/, suffix: "96ed4d2c4", music: "media_player.grahams_echo_media_player" },
};

const hassNow = () => document.querySelector("home-assistant")?.hass;
const activeDisplay = () => Object.entries(DISPLAY).find(([, value]) => value.path.test(location.pathname));
const prefKey = (room) => `housevoice.doorbell.${room}.enabled`;
const optedIn = (room) => {
  try { return localStorage.getItem(prefKey(room)) === "1"; } catch { return false; }
};
const hasWalkie = (root) => [...root.querySelectorAll("*")].some((node) =>
  (node.localName.startsWith("housevoice-walkie-") && node.hasAttribute("active")) || (node.shadowRoot && hasWalkie(node.shadowRoot)));
const hourIn = (zone) => Number(new Intl.DateTimeFormat("en-GB", {
  timeZone: zone || "UTC", hourCycle: "h23", hour: "2-digit",
}).format(new Date()));
function busy(hass, display) {
  const states = hass.states;
  const suffix = display.suffix;
  const id = `vaca_${suffix}`;
  const state = (entity) => states[entity]?.state;
  const hour = hourIn(hass.config?.time_zone);
  if (document.hidden || hour >= 21 || hour < 7) return true;
  const dnd = state(`switch.${id}_do_not_disturb`);
  if (state(`assist_satellite.${id}`) !== "idle" ||
      !["idle", "off", "standby"].includes(state(`media_player.${id}_media_player`)) ||
      !["idle", "off", "standby"].includes(state(display.music)) ||
      state(`switch.${id}_alarm`) !== "off" ||
      (dnd !== undefined && dnd !== "off")) return true;
  if (state(`switch.${id}_screen`) !== "on" ||
      ["active", "paused"].includes(state("timer.housevoice_kids_timer")) ||
      ["triggered", "pending"].includes(state("alarm_control_panel.alarmo"))) return true;
  return hasWalkie(document);
}

let current;
export function showDoorbellPreview(hass, { simulated = false } = {}) {
  if (current) return;
  const mount = document.querySelector("home-assistant")?.shadowRoot;
  if (!mount) return;
  const camera = hass?.states[CAMERA];
  if (!camera || ["unavailable", "unknown"].includes(camera.state)) return;
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Front Door visitor preview");
  dialog.style.cssText = "width:min(92vw,650px);color:#eef7ff;background:#0b1d2c;border:1px solid #34516a;border-radius:14px;padding:14px";
  dialog.innerHTML = `<h2 style="margin:0 0 8px">Front Door visitor${simulated ? " · simulation" : ""}</h2>
    <div style="margin:7px 0;display:flex;gap:8px"><button data-dismiss autofocus>Dismiss</button><button data-enlarge>Enlarge</button></div>
    <small role="status">Connecting to Front Door…</small>`;
  const stream = document.createElement("ha-camera-stream");
  stream.style.cssText = "display:block;aspect-ratio:16/9;background:#02070b";
  stream.hass = hass;
  stream.stateObj = camera;
  stream.muted = true;
  stream.allowExoPlayer = false;
  stream.addEventListener("camera-stream-status-changed", ({ detail }) => {
    dialog.querySelector("[role=status]").textContent = detail?.unavailable || detail?.disconnected ?
      "Front Door live stream is unavailable." : detail?.connecting ? "Connecting to Front Door…" : "Front Door · live";
  });
  let previous = document.activeElement;
  while (previous?.shadowRoot?.activeElement) previous = previous.shadowRoot.activeElement;
  dialog.append(stream);
  mount.append(dialog);
  current = dialog;
  dialog.querySelector("[data-dismiss]").onclick = () => dialog.close();
  const enlarge = dialog.querySelector("[data-enlarge]");
  enlarge.onclick = () => {
    const large = enlarge.textContent === "Enlarge";
    dialog.style.width = large ? "min(96vw,1250px)" : "min(92vw,650px)";
    enlarge.textContent = large ? "Reduce" : "Enlarge";
  };
  const timer = setTimeout(() => dialog.close(), 30000);
  dialog.addEventListener("close", () => {
    clearTimeout(timer);
    stream.remove();
    dialog.remove();
    current = null;
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }, { once: true });
  dialog.showModal();
  return dialog;
}

let started = Date.now();
let seen = 0;
let lastPreview = 0;
let settings;

function preferences() {
  if (settings?.isConnected) return;
  const display = activeDisplay();
  if (!display) return;
  const [room] = display;
  const panel = document.createElement("dialog");
  settings = panel;
  panel.style.cssText = "width:min(90vw,420px);color:#eef7ff;background:#0b1d2c;border:1px solid #34516a;border-radius:14px;padding:14px";
  panel.innerHTML = `<h2>Doorbell preview · ${room}</h2><p>Applies only to this browser and this dashboard. Preview is quiet between 9 PM and 7 AM Home Assistant time, and only runs when this display is idle.</p>
    <label><input type="checkbox"> Enable on this display</label><p role="status"></p><button>Done</button>`;
  const checkbox = panel.querySelector("input");
  checkbox.checked = optedIn(room);
  checkbox.onchange = () => {
    try { localStorage.setItem(prefKey(room), checkbox.checked ? "1" : "0"); }
    catch { panel.querySelector("[role=status]").textContent = "This browser did not allow saving your preference."; }
  };
  panel.querySelector("button").onclick = () => panel.close();
  panel.onclose = () => {
    panel.remove();
    const url = new URL(location.href);
    url.searchParams.delete("doorbell-settings");
    history.replaceState(history.state, "", url);
  };
  document.body.append(panel);
  panel.showModal();
}

// No registry writes, wake requests or global event subscription. A normal HA
// state update carries last_triggered; an inactive/disabled display does nothing.
setInterval(() => {
  const entry = activeDisplay();
  if (entry && new URLSearchParams(location.search).has("doorbell-settings")) preferences();
  const hass = hassNow();
  if (!hass || !entry || !optedIn(entry[0])) {
    if (current?.dataset.live) current.close();
    started = Date.now();
    return;
  }
  const automation = hass.states[AUTOMATION];
  const timestamp = Date.parse(automation?.attributes?.last_triggered || "");
  if (current?.dataset.live && (automation?.state !== "on" || busy(hass, entry[1]))) current.close();
  if (automation?.state !== "on" || !Number.isFinite(timestamp) || timestamp <= seen || timestamp <= started) return;
  seen = timestamp;
  if (Date.now() - timestamp > PREVIEW_AGE || Date.now() - lastPreview < 45000 || settings?.open ||
      document.querySelector("dialog[open]") || busy(hass, entry[1])) return;
  const dialog = showDoorbellPreview(hass);
  if (dialog) {
    dialog.dataset.live = "1";
    lastPreview = Date.now();
  }
}, 1000);
