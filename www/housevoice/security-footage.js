const DAY = 86400;
const LIMIT = 96 * 1024 * 1024;
const clamp = (value, max) => Math.max(0, Math.min(max, value));
const clipsAt = (clips, second) => clips.findIndex(({ start, end }) => start <= second && second < end);
const wallInput = (seconds) => new Date(clamp(Math.floor(seconds), DAY - 1) * 1000).toISOString().slice(11, 19);
const moveDate = (date, days) => new Date(Date.parse(`${date}T00:00Z`) + days * DAY * 1000).toISOString().slice(0, 10);
const timeId = (date, seconds) =>
  new Date(Date.parse(`${date}T00:00Z`) + Math.floor(seconds) * 1000).toISOString().slice(0, 19).replace(/\D/g, "");
const wallSeconds = (text) => text.split(":").reduce((acc, value) => acc * 60 + Number(value), 0);
const sameOrigin = (url) => {
  const resolved = new URL(url, location.href);
  if (resolved.origin !== location.origin) throw new Error("Home Assistant did not return a local media URL.");
  return resolved;
};

export function boundedId(clip, date, start, end) {
  const parts = clip.id.split("|");
  if (parts.length !== 7 || !parts[0].endsWith("/FILE") ||
      start < clip.start || end > clip.end || Math.floor(start) >= Math.floor(end)) {
    throw new Error("The NVR did not supply a valid clip for those bounds.");
  }
  return [...parts.slice(0, 5), timeId(date, start), timeId(date, end)].join("|");
}

// Serialize all browser-buffered requests in this document. The HA Reolink
// proxy cancels a previous download on the same NVR, even across channels.
let queue = Promise.resolve();
export function readFootage(card, id, signal, progress = () => {}) {
  const job = queue.then(async () => {
    signal.throwIfAborted();
    let url;
    try {
      const result = await card._hass.callWS({ type: "media_source/resolve_media", media_content_id: id });
      url = sameOrigin(card._hass.hassUrl(result.url));
    } catch {
      throw new Error("Home Assistant could not resolve this NVR clip. Check the selected date and try again.");
    }
    signal.throwIfAborted();
    let response;
    try {
      response = await fetch(url, { signal, cache: "no-store" });
    } catch {
      signal.throwIfAborted();
      throw new Error("The NVR connection failed. Close other playback sessions and try again.");
    }
    if (!response.ok || !response.body || !/^video\/mp4\b/i.test(response.headers.get("content-type") || "")) {
      await response.body?.cancel();
      throw new Error(`No MP4 returned (HTTP ${response.status}). Check footage availability or use Low quality.`);
    }
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > LIMIT) throw new Error("A segment exceeded 96 MiB. Select Low quality or a shorter range.");
        chunks.push(value);
        progress(length);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    const blob = new Blob(chunks, { type: "video/mp4" });
    const header = await blob.slice(4, 8).text();
    if (length < 1024 || header !== "ftyp") throw new Error("The NVR returned an empty or invalid MP4.");
    return blob;
  });
  queue = job.catch(() => {});
  return job;
}

export function filename(camera, date, time, suffix) {
  return `${camera.name.replace(/[^a-z0-9]+/gi, "-")}_${date}_${wallInput(time).replaceAll(":", "-")}${suffix}`;
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function captureFrame(video) {
  if (!video?.videoWidth || video.readyState < 2 || video.seeking) {
    throw new Error("Wait until a recording frame is visible, then try again.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  try {
    canvas.getContext("2d").drawImage(video, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (blob) return blob;
  } catch {
    throw new Error("This browser does not allow frame capture from the current stream.");
  }
  throw new Error("The displayed frame could not be captured.");
}

export async function inspectMp4(blob) {
  const video = document.createElement("video");
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve, reject) => {
      const done = (error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve({ width: video.videoWidth, height: video.videoHeight, duration: video.duration });
      };
      const timer = setTimeout(() => done(new Error("The MP4 did not open in this browser.")), 8000);
      video.onloadeddata = () => done();
      video.onerror = () => done(new Error("The browser could not decode this MP4. Try Low quality for playback."));
      video.preload = "auto";
      video.src = url;
    });
  } finally {
    video.onloadeddata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function datesFor(card, camera, quality) {
  const resolution = await card.resolutionNode(quality, camera);
  if (!resolution) throw new Error("No recordings at this quality for this camera.");
  return (await card.browse(card.mediaId(resolution))).children || [];
}

export async function clipsFor(card, dates, date) {
  const item = dates.find(({ title }) => card.dateText(title) === date);
  if (!item) return [];
  return ((await card.browse(card.mediaId(item))).children || [])
    .filter(({ can_play }) => can_play).map((clip) => card.toClip(clip))
    .filter(({ duration, start }) => duration > 0 && start < DAY).sort((a, b) => a.start - b.start);
}

export function overlaps(clips, start, end) {
  const segments = [];
  let cursor = start;
  let gaps = 0;
  for (const clip of clips) {
    const a = Math.max(cursor, clip.start);
    const b = Math.min(end, clip.end);
    if (b <= a || b - a < 1) continue;
    gaps += a - cursor;
    segments.push({ clip, start: a, end: b });
    cursor = b;
    if (cursor >= end) break;
  }
  return { segments, gaps: gaps + end - cursor };
}

// The NVR API supplies local wall-clock strings, not offset-tagged timestamps.
// Describe ambiguous/missing local hours without guessing which folded clip is meant.
export function dstRanges(date, zone) {
  const midnight = Date.parse(`${date}T00:00Z`);
  if (!Number.isFinite(midnight)) return [];
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
  });
  const counts = Array(96).fill(0);
  for (let minute = -15 * 60; minute < 40 * 60; minute += 15) {
    const parts = Object.fromEntries(format.formatToParts(midnight + minute * 60000).map(({ type, value }) => [type, value]));
    if (`${parts.year}-${parts.month}-${parts.day}` === date) counts[(Number(parts.hour) * 60 + Number(parts.minute)) / 15]++;
  }
  const ranges = [];
  counts.forEach((count, i) => {
    if (count === 1) return;
    const kind = count ? "repeated" : "missing";
    if (ranges.at(-1)?.kind === kind && ranges.at(-1).end === i * 900) ranges.at(-1).end += 900;
    else ranges.push({ kind, start: i * 900, end: (i + 1) * 900 });
  });
  return ranges;
}

export { DAY, clamp, clipsAt, moveDate, wallInput, wallSeconds };
