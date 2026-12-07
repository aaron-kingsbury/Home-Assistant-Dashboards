import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { ENTITY, garageModel, MAX_CAPTURE_AGE } from "../../www/housevoice/garage-remote.js";

const now = Date.parse("2026-12-06T02:00:00Z");
const states = (values) => Object.fromEntries(
  Object.entries(values).map(([key, state]) => [ENTITY[key], {state}]),
);
const model = (values, flag) => garageModel(states(values), flag, now);

test("unvalidated and non-boolean flags never turn raw or contact reports into Closed", () => {
  for (const flag of [false, undefined, null, "true", 1]) {
    const m = model({contact:"off", raw:"0"}, flag);
    assert.equal(m.position, "unknown");
    assert.equal(m.doorLabel, "Unverified");
    assert.equal(m.operation, "Control unavailable");
    assert.equal(m.diagnostics.contact, "off");
  }
});

test("validated position uses only the normalized contact", () => {
  assert.equal(model({contact:"off", raw:"0"}, true).doorLabel, "Closed");
  assert.equal(model({contact:"on", raw:"255"}, true).doorLabel, "Not fully closed");
  for (const contact of ["unavailable", "unknown", "255", ""]) {
    assert.equal(model({contact, raw:"0", classification:"Closed", r2:"on"}, true).doorLabel, "Unknown");
  }
});

test("fresh estimates never override position; conflict warning requires verified contact", () => {
  const values = {contact:"on", worker:"on", classification:"Closed", confidence:"92.1",
    capture:new Date(now - 10_000).toISOString()};
  assert.equal(model(values, false).disagreement, false);
  const m = model(values, true);
  assert.equal(m.position, "open");
  assert.equal(m.cameraDetail, "Experimental · 92.1% match");
  assert.equal(m.disagreement, true);
});

test("unknown, missing, stale, future, and offline camera data are not estimates", () => {
  const values = {classification:"Closed", confidence:"91", worker:"on",
    capture:new Date(now - 500).toISOString()};
  assert.equal(model({...values, classification:"Unknown"}, false).cameraStatus, "Unknown");
  assert.equal(model({...values, worker:"off"}, false).cameraStatus, "Worker offline");
  assert.equal(model({...values, worker:"unavailable"}, false).cameraStatus, "Worker unknown");
  for (const capture of ["", "unavailable", new Date(now + 11_000).toISOString(),
    new Date(now - MAX_CAPTURE_AGE - 1).toISOString()]) {
    const m = model({...values, capture}, false);
    assert.equal(m.cameraStatus, "Capture stale");
    assert.equal(m.experimental, "unknown");
  }
});

test("Zooz node health, not relay state, determines controller connectivity", () => {
  assert.equal(model({node:"alive", r2:"off"}).nodeStatus, "Online");
  assert.equal(model({node:"dead", r2:"on"}).nodeStatus, "Offline");
  assert.equal(model({node:"asleep"}).nodeStatus, "Asleep");
  assert.equal(model({node:"unavailable"}).nodeStatus, "Unknown");
});

test("production mirror defaults to unvalidated and frontend has no actuation path", () => {
  const dashboard = JSON.parse(readFileSync(new URL("../dashboards/garage-remote.json", import.meta.url)));
  const [card] = dashboard.views[0].cards;
  assert.deepEqual(card, {type:"custom:housevoice-garage-remote", contact_validated:false});
  const source = readFileSync(new URL("../../www/housevoice/garage-remote.js", import.meta.url), "utf8");
  assert.match(source, /id="operation" disabled aria-describedby="safety"/);
  assert.doesNotMatch(source, /\b(?:callService|callWS|fetch|sendMessagePromise|perform-action)\b/);
});

test("v3 launcher keeps the Garage Remote identity and uses one plain same-window link", () => {
  const base = new URL("../../www/housevoice/garage-remote-app/", import.meta.url);
  const html = readFileSync(new URL("index.html", base), "utf8");
  const manifest = JSON.parse(readFileSync(new URL("manifest.webmanifest", base), "utf8"));
  assert.match(html, /<title>Garage Remote<\/title>/);
  assert.match(html, /name="apple-mobile-web-app-title" content="Garage Remote"/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon\.png"/);
  assert.match(html, /rel="manifest" href="manifest\.webmanifest\?v=3"/);
  assert.deepEqual(html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi), [
    '<a href="/garage-remote/home?kiosk">Open Garage Remote</a>',
  ]);
  assert.doesNotMatch(html, /<(?:script|base|iframe|form|button)\b|http-equiv|diagnostic/i);
  assert.deepEqual(
    [manifest.id, manifest.name, manifest.short_name, manifest.display, manifest.scope, manifest.start_url],
    ["/local/housevoice/garage-remote-app/", "Garage Remote", "Garage Remote", "standalone", "/",
      "/local/housevoice/garage-remote-app/index.html?entry=app&v=3"],
  );
});

const moduleUrl = process.env.GARAGE_REMOTE_MODULE_URL;
const artifacts = process.env.GARAGE_REMOTE_SCREENSHOTS;

test("isolated Chromium: responsive layout, alternate states, and player lifecycle", {
  skip: !moduleUrl || !artifacts, timeout: 25000,
}, async (t) => {
  const response = await fetch(moduleUrl);
  assert.ok(response.ok);
  const source = await response.text();
  const profile = await mkdtemp(join(artifacts, "chromium-test-"));
  const chrome = spawn("chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
    "--disable-gpu", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "about:blank"],
  {stdio:["ignore", "ignore", "ignore", "pipe", "pipe"]});
  let sequence = 0, buffer = "";
  const requests = new Map();
  chrome.stdio[4].setEncoding("utf8");
  chrome.stdio[4].on("data", (part) => {
    buffer += part;
    let end;
    while ((end = buffer.indexOf("\0")) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      requests.get(message.id)?.(message);
    }
  });
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { requests.delete(id); reject(Error(`${method} timed out`)); }, 7000);
    requests.set(id, (message) => {
      requests.delete(id);
      clearTimeout(timer);
      if (message.error) reject(Error(message.error.message));
      else resolve(message.result);
    });
    chrome.stdio[3].write(`${JSON.stringify({id, method, params, sessionId})}\0`);
  });
  const exited = new Promise((resolve) => {
    chrome.once("error", resolve);
    chrome.once("exit", resolve);
  });
  try {
    const {targetId} = (await cdp("Target.getTargets")).targetInfos.find((x) => x.type === "page");
    const {sessionId} = await cdp("Target.attachToTarget", {targetId, flatten:true});
    const page = (method, params) => cdp(method, params, sessionId);
    const evaluate = async (expression) => {
      const result = await page("Runtime.evaluate", {expression, awaitPromise:true, returnByValue:true});
      assert.ok(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
      return result.result.value;
    };
    const size = (width, height) => page("Emulation.setDeviceMetricsOverride",
      {width, height, deviceScaleFactor:1, mobile:width < 840});
    await page("Page.enable");
    await evaluate(`(async () => {
      document.head.innerHTML = '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#071927}</style>';
      const module = await import(URL.createObjectURL(new Blob([${JSON.stringify(source)}], {type:"text/javascript"})));
      window.card = document.createElement("housevoice-garage-remote");
      document.body.append(card);
      window.el = (id) => card.shadowRoot.getElementById(id);
      window.fixture = (validated, data, label) => {
        card.setConfig({contact_validated:validated});
        card.hass = {states:Object.fromEntries(Object.entries(data).map(([key,state]) =>
          [module.ENTITY[key], {state,last_changed:"2026-12-06T02:00:00Z"}]))};
        card.shadowRoot.querySelector(".tag").textContent = "Simulated · " + label;
      };
      window.measure = () => ({
        viewport:innerWidth, clientWidth:document.documentElement.clientWidth,
        scrollWidth:document.documentElement.scrollWidth,
        button:el("operation").getBoundingClientRect().bottom,
        diagnostics:card.shadowRoot.querySelector("summary").getBoundingClientRect().bottom,
        disabled:el("operation").disabled, door:el("door").textContent,
      });
    })()`);
    const baseline = {contact:"off", raw:"0", r2:"off", node:"alive", worker:"on",
      classification:"Unknown", confidence:"0", capture:new Date().toISOString(), camera:"unavailable"};
    const fixture = (validated, values, label) => evaluate(
      `fixture(${validated},${JSON.stringify({...baseline,...values})},${JSON.stringify(label)})`,
    );
    await fixture(false, {}, "layout");
    for (const [w,h] of [[375,812],[390,844],[430,932],[768,1024],[844,390],[1366,900]]) {
      await size(w,h);
      const result = await evaluate("measure()");
      assert.equal(result.viewport,w);
      assert.equal(result.scrollWidth,result.clientWidth);
      assert.ok(result.button < h);
      if (h >= 800) assert.ok(result.diagnostics <= h);
      assert.equal(result.door,"Unverified");
      assert.equal(result.disabled,true);
      t.diagnostic(`${w}×${h}: no horizontal overflow; control visible; diagnostics bottom ${Math.round(result.diagnostics)}px`);
    }
    await size(390,844);
    const samples = [
      ["closed",{classification:"Closed", confidence:"94"},"Closed"],
      ["open",{contact:"on", raw:"255", classification:"Not Closed", confidence:"91"},"Not fully closed"],
      ["unknown",{contact:"unavailable", raw:"0", classification:"Closed", capture:new Date(0).toISOString(), node:"dead"},"Unknown"],
    ];
    for (const [name,values,label] of samples) {
      await fixture(true,values,name);
      assert.equal(await evaluate("measure().door"),label);
      assert.equal(await evaluate("measure().disabled"),true);
      const {data} = await page("Page.captureScreenshot",{format:"png",fromSurface:true});
      await writeFile(join(artifacts,`simulated-${name}.png`),Buffer.from(data,"base64"));
    }
    assert.equal(await evaluate('el("camera-status").textContent'),"Capture stale");
    assert.equal(await evaluate('el("node-status").textContent'),"Offline");
    const stages = await evaluate(`(() => {
      let mounts = 0, unmounts = 0, clicks = 0;
      customElements.define("ha-camera-stream",class extends HTMLElement {
        connectedCallback(){mounts++} disconnectedCallback(){unmounts++}
      });
      fixture(false,${JSON.stringify({...baseline,camera:"idle"})},"player lifecycle");
      const original = card.stream;
      el("operation").addEventListener("click",() => clicks++);
      el("operation").click();
      el("reconnect").click();
      const replaced = !!card.stream && card.stream !== original;
      el("enlarge").click();
      const enlarged = card.viewer.classList.contains("expanded");
      el("restore").click();
      const restored = !card.viewer.classList.contains("expanded");
      card.inDashboard = true;
      window.dispatchEvent(new Event("location-changed"));
      const released = !card.stream;
      card.remove();
      return {mounts,unmounts,clicks,replaced,enlarged,restored,released};
    })()`);
    assert.deepEqual(stages,{mounts:2,unmounts:2,clicks:0,replaced:true,enlarged:true,restored:true,released:true});
  } finally {
    chrome.kill();
    await exited;
    await rm(profile,{recursive:true,force:true});
  }
});
