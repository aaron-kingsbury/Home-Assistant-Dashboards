import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const assets = new URL("../../www/housevoice/", import.meta.url);
const launcher = new URL("garage-remote-ios/", assets);

test("isolated launcher preserves the diagnostic metadata and exact manual link", () => {
  const html = readFileSync(new URL("launch.html", launcher), "utf8");
  assert.deepEqual(html.match(/<(?:meta|link)\b[^>]+>/g), [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="referrer" content="no-referrer">',
    '<meta name="theme-color" content="#10283d">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-title" content="Garage Remote">',
    '<link rel="manifest" href="launch.webmanifest">',
    '<link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png">',
    '<link rel="icon" type="image/svg+xml" href="garage-remote.svg">',
  ]);
  assert.match(html, /<title>Garage Remote<\/title>/);
  assert.deepEqual(html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi), [
    '<a href="/garage-remote/home?kiosk">Open Garage Remote</a>',
  ]);
  assert.doesNotMatch(html, /<(?:script|base|iframe|form|button|textarea)\b|diagnostic/i);
});

test("isolated manifest and local icons match the diagnostic install pattern", () => {
  const manifest = JSON.parse(readFileSync(new URL("launch.webmanifest", launcher), "utf8"));
  assert.deepEqual(manifest, {
    id: "/local/housevoice/garage-remote-ios/",
    name: "Garage Remote",
    short_name: "Garage Remote",
    start_url: "/local/housevoice/garage-remote-ios/launch.html?entry=app",
    scope: "/",
    display: "standalone",
    theme_color: "#10283d",
    background_color: "#071927",
    icons: [
      {src: "garage-remote-192.png", sizes: "192x192", type: "image/png"},
      {src: "garage-remote-512.png", sizes: "512x512", type: "image/png"},
    ],
  });
  for (const icon of ["apple-touch-icon.png", "garage-remote.svg", ...manifest.icons.map(({src}) => src)]) {
    assert.deepEqual(readFileSync(new URL(icon, launcher)),
      readFileSync(new URL(`garage-remote-app/${icon}`, assets)), icon);
  }
});
