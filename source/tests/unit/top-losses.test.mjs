import test from "node:test";
import assert from "node:assert/strict";
import {
  lossReview,
  measuredEvents,
  topLosses,
} from "../../app/data/measured-events.js";
import { compareSection } from "../../app/data/section-comparison.js";
import { trajectoryFixture, duckFile } from "../fixtures/trajectory-source.mjs";

const windowAt = (startM, endM, changeS) => ({ startM, endM, changeS });

test("largest unrounded losses win overlaps; shared endpoints are allowed", () => {
  const episodes = Object.freeze([
    windowAt(20, 45, 0.5001),
    windowAt(35, 60, 0.5002),
    windowAt(40, 50, 0.4),
    windowAt(0, 35, 0.15),
    windowAt(60, 85, 0.15),
    windowAt(30, 70, 0.2),
    windowAt(70, 100, 0.05),
    windowAt(100, 110, 0.1),
  ]);
  assert.deepEqual(topLosses(episodes), [
    episodes[1],
    episodes[3],
    episodes[4],
    episodes[7],
  ]);
});

test("exclude missing, nonfinite, zero and negative changes without padding", () => {
  const skipped = [null, undefined, NaN, Infinity, -Infinity, 0, -1].map(
    (v, i) => windowAt(i, i + 1, v),
  );
  assert.deepEqual(topLosses(skipped), []);
  assert.deepEqual(topLosses([]), []);
  const positive = windowAt(20, 30, 0.0003);
  assert.deepEqual(topLosses([...skipped, positive]), [positive]);
});

async function setup(t, variant) {
  const { source } = trajectoryFixture({ variant });
  await source.open(duckFile());
  t.after(() => source.dispose());
  await source.comparePair("1", "2");
  return source;
}
test("ranked sections retain the same bounds and delta as the Phase 5 card after swaps", async (t) => {
  const source = await setup(t, "losses");
  const episodes = measuredEvents(source.analysis);
  assert.equal(episodes.length, 8);
  const selected = topLosses(episodes);
  assert.deepEqual(
    selected.map((e) => e.startM),
    [280, 1030, 1280, 1780, 530],
  );
  for (const [i, e] of selected.entries()) {
    const card = compareSection(source.analysis, e.startM, e.endM);
    assert.equal(card.changeS, e.changeS);
    assert.ok(e.changeS > 0);
    assert.ok(!i || e.changeS <= selected[i - 1].changeS);
    for (const prior of selected.slice(0, i))
      assert.ok(prior.endM <= e.startM || prior.startM >= e.endM);
  }
  await source.comparePair("2", "1");
  const reversed = measuredEvents(source.analysis);
  assert.equal(reversed.length, episodes.length);
  reversed.forEach((e, i) => assert.equal(e.changeS, -episodes[i].changeS));
  assert.deepEqual(topLosses(reversed), []);
});
test("an internal time gap with valid endpoints excludes the full section, but retains its neighbours", async (t) => {
  const { analysis } = await setup(t, "losses-partial");
  const episodes = measuredEvents(analysis);
  assert.equal(episodes.length, 3);
  const gap = episodes[1];
  for (const d of [gap.startM, gap.endM])
    assert.ok(Number.isFinite(analysis.sample("2", "deltaS", d)));
  assert.equal(gap.changeS, null);
  assert.equal(compareSection(analysis, gap.startM, gap.endM).changeS, null);
  assert.deepEqual(topLosses(episodes), [episodes[2], episodes[0]]);
});
test("no matched braking episodes means no inferred sections", async (t) => {
  const { analysis } = await setup(t, "losses-none");
  assert.deepEqual(topLosses(measuredEvents(analysis)), []);
});

test("an invalid window cannot outrank a confirmed loss", () => {
  const valid = windowAt(75, 110, 0.02);
  assert.deepEqual(
    topLosses([
      windowAt(NaN, 110, 0.3),
      windowAt(10, Infinity, 0.5),
      windowAt(120, 110, 0.9),
      windowAt(76, 76, 0.6),
      valid,
    ]),
    [valid],
  );
});

test("views share a review only within one analysis and count timed pairs before ranking", async (t) => {
  const source = await setup(t, "losses-partial");
  const original = lossReview(source.analysis);
  assert.equal(lossReview(source.analysis), original);
  assert.equal(original.episodes.length, 3);
  assert.equal(original.timed, 2);
  assert.equal(original.losses.length, 2);
  await source.comparePair("2", "1");
  const reversed = lossReview(source.analysis);
  assert.notEqual(reversed, original);
  assert.equal(reversed.timed, 2);
  assert.deepEqual(reversed.losses, []);
});
