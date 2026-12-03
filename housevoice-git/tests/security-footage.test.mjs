import assert from "node:assert/strict";
import { test } from "node:test";
import { boundedId, dstRanges, moveDate, overlaps } from "../../www/housevoice/security-footage.js";

const mockClip = {
  id: "media-source://reolink/FILE|entry|5|sub|sample.mp4|20261129235800|20261130000300",
  start: 86280,
  end: 86580,
};

test("subclip bounds roll to the following day without extending the recording", () => {
  assert.match(boundedId(mockClip, "2026-11-29", 86388, 86420), /\|20261129235948\|20261130000020$/);
  assert.throws(() => boundedId(mockClip, "2026-11-29", 86000, 86420), /valid clip/);
  assert.equal(moveDate("2026-12-31", 1), "2027-01-01");
});

test("exports report gaps and never duplicate footage at overlapping clip boundaries", () => {
  const clips = [{ start: 0, end: 300 }, { start: 298, end: 598 }, { start: 620, end: 900 }];
  const result = overlaps(clips, 280, 650);
  assert.deepEqual(result.segments.map(({ start, end }) => [start, end]), [[280, 300], [300, 598], [620, 650]]);
  assert.equal(result.gaps, 22);
});

test("the timeline flags spring gaps and rejects ambiguous fall-back times", () => {
  assert.deepEqual(dstRanges("2026-03-08", "America/New_York"), [{ kind: "missing", start: 7200, end: 10800 }]);
  assert.deepEqual(dstRanges("2026-11-01", "America/New_York"), [{ kind: "repeated", start: 3600, end: 7200 }]);
  assert.deepEqual(dstRanges("2026-11-29", "America/New_York"), []);
});
