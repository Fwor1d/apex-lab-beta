import test from "node:test";
import assert from "node:assert/strict";
import {
  cornerReview,
  enclosingEpisode,
} from "../../app/data/corner-review.js";
import { compareSection } from "../../app/data/section-comparison.js";
import { measuredEvents } from "../../app/data/measured-events.js";
import { analysisFixture, duckFile } from "../fixtures/analysis-source.mjs";

async function pair(t, mutate = () => {}) {
  const { source } = analysisFixture({
    mutation(profile, role) {
      profile.samples.forEach((s, i) => {
        const x = i - 5 * role;
        s.brake = x >= 100 && x < 120 ? 0.5 : 0;
        s.speedMps = 20 + 2 * role + Math.min(20, Math.abs(x - 130) * 0.2);
        s.throttle = x >= 122 ? 0.8 : 0;
        mutate(s, i, role);
      });
    },
  });
  await source.open(duckFile());
  t.after(() => source.dispose());
  await source.comparePair("1", "2");
  return source;
}
function review(analysis) {
  const [episode] = measuredEvents(analysis);
  const section = compareSection(analysis, episode.startM, episode.endM);
  const detail = cornerReview(analysis, episode, section);
  return { episode, section, ...detail };
}

test("common splits partition the card and preserve exact bounds after swapping", async (t) => {
  const source = await pair(t);
  const result = review(source.analysis);
  assert.deepEqual(
    result.parts.map((p) => [p.startM, p.endM, p.events]),
    [
      [200, 250, ["release"]],
      [250, 270, ["minimum", "acceleration"]],
      [270, 400, ["exit"]],
    ],
  );
  assert.equal(result.differences.startM, 10);
  assert.equal(result.differences.endM, 10);
  assert.equal(result.differences.minSpeedMps, 2);
  assert.equal(result.differences.accelerationM, 10);
  assert.equal(result.differences.fullThrottleM, null);
  for (const p of result.parts)
    assert.equal(
      p.changeS,
      compareSection(source.analysis, p.startM, p.endM).changeS,
    );
  const sum = result.parts.reduce((s, p) => s + p.changeS, 0);
  assert.ok(Math.abs(sum - result.section.changeS) < 1e-10);
  await source.comparePair("2", "1");
  const reversed = review(source.analysis);
  assert.equal(reversed.differences.startM, -10);
  assert.equal(reversed.differences.minSpeedMps, -2);
  assert.equal(reversed.parts.length, result.parts.length);
  for (const [i, p] of reversed.parts.entries()) {
    assert.equal(p.startM, result.parts[i].startM);
    assert.equal(p.endM, result.parts[i].endM);
    assert.ok(Math.abs(p.changeS + result.parts[i].changeS) < 1e-10);
  }
});

test("speed gaps suppress speed landmarks on both timelines of the time breakdown", async (t) => {
  const source = await pair(t, (s, i, role) => {
    if (role && i === 150) s.speedMps = null;
  });
  const result = review(source.analysis);
  assert.equal(result.differences.minSpeedMps, null);
  assert.equal(result.differences.accelerationM, null);
  assert.deepEqual(
    result.parts.map((p) => p.events),
    [["release"], ["exit"]],
  );
  assert.ok(Number.isFinite(result.section.a.accelerationM));
  assert.equal(result.section.b.accelerationM, null);
});

test("no split crosses missing time or borrows a neighbouring episode", async (t) => {
  const { analysis } = await pair(t);
  const { episode, section } = review(analysis);
  assert.deepEqual(
    cornerReview(analysis, episode, { ...section, changeS: null }).parts,
    [],
  );
  assert.deepEqual(
    cornerReview({ ...analysis, intervalDelta: () => null }, episode, section)
      .parts,
    [],
  );
  assert.equal(
    cornerReview(analysis, { ...episode, endM: 395 }, section),
    null,
  );
  assert.equal(
    cornerReview(analysis, { startM: 200, endM: 400 }, section),
    null,
  );
});

test("local cuts follow distance order even when acceleration precedes brake release", async (t) => {
  const { analysis } = await pair(t);
  const { episode, section } = review(analysis);
  const changed = { ...episode, a: { ...episode.a, endM: 290 } };
  const result = cornerReview(analysis, changed, section);
  assert.deepEqual(
    result.parts.map((p) => p.endM),
    [270, 290, 400],
  );
  assert.deepEqual(result.parts[0].events, ["minimum", "acceleration"]);
});

test("offer only a unique fully enclosing measured section", () => {
  const first = { startM: 20, endM: 115 },
    second = { startM: 90, endM: 190 };
  const episodes = [first, second];
  assert.equal(enclosingEpisode(episodes, 20, 90), first);
  assert.equal(enclosingEpisode(episodes, 120, 190), second);
  for (const [start, end] of [
    [95, 100],
    [80, 130],
    [22, 22],
    [10, 25],
    [160, NaN],
  ])
    assert.equal(enclosingEpisode(episodes, start, end), null);
});
