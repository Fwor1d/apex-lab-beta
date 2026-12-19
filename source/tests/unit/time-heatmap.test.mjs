import test from "node:test";
import assert from "node:assert/strict";
import { timeHeatmap, heatPaths } from "../../app/data/time-heatmap.js";
import { compareSection } from "../../app/data/section-comparison.js";
import { trajectoryFixture, duckFile } from "../fixtures/trajectory-source.mjs";

async function setup(t, variant) {
  const { source } = trajectoryFixture({ variant });
  await source.open(duckFile());
  t.after(() => source.dispose());
  await source.comparePair("1", "2");
  return source;
}

test("common windows share the card's signed local delta and swap with A/B", async (t) => {
  const source = await setup(t, "losses-mixed");
  const original = timeHeatmap(source.analysis);
  assert.equal(original, timeHeatmap(source.analysis));
  assert.ok(original.bins[0].changeS < 0);
  assert.ok(original.bins.at(-1).changeS > 0);
  assert.equal(original.timed, original.bins.length);
  for (const { startM, endM, changeS } of original.bins)
    assert.equal(
      changeS,
      compareSection(source.analysis, startM, endM).changeS,
    );
  const total = original.bins.reduce((sum, bin) => sum + bin.changeS, 0);
  assert.ok(
    Math.abs(
      total - source.analysis.intervalDelta(...source.analysis.summary.bounds),
    ) < 1e-10,
  );
  await source.comparePair("2", "1");
  const reversed = timeHeatmap(source.analysis);
  assert.notEqual(original, reversed);
  assert.equal(reversed.bins.length, original.bins.length);
  reversed.bins.forEach((bin, i) => {
    const forward = original.bins[i];
    assert.equal(bin.startM, forward.startM);
    assert.equal(bin.endM, forward.endM);
    assert.ok(Math.abs(bin.changeS + forward.changeS) < 1e-10);
  });
});

test("no interpolation across an internal time gap, even with valid endpoints", async (t) => {
  const { analysis } = await setup(t, "losses-partial");
  const heat = timeHeatmap(analysis);
  const gap = heat.indexAt(485);
  assert.equal(heat.bins[gap].changeS, null);
  assert.ok(heat.bins[gap - 1].changeS > 0);
  assert.ok(heat.bins[gap + 1].changeS > 0);
  assert.ok(heat.timed < heat.bins.length);
  const { startM, endM } = heat.bins[gap];
  const paths = heatPaths(
    heat,
    lap([startM - 4, startM + 1, endM - 1, endM + 4]),
  );
  assert.ok(paths.every((d) => !d));
});

function fixed(bounds, delta) {
  const mapping = { connected: () => true };
  return timeHeatmap({
    summary: { bounds, pair: { a: "1", b: "2" } },
    mappings: { 1: mapping, 2: mapping },
    intervalDelta: () => delta,
  });
}
function lap(distances) {
  return {
    samples: distances.map((distanceM) => ({ distanceM, x: distanceM, y: 1 })),
    links: distances.map((_, i) => i > 0),
  };
}
test("fractional boundaries are adjacent, exact finish belongs to the last window", () => {
  const heat = fixed([12.1, 142.5], 0);
  assert.equal(heat.timed, 3);
  assert.equal(heat.peak, 0);
  assert.equal(heat.bins[0].startM, 12.1);
  assert.equal(heat.bins.at(-1).endM, 142.5);
  assert.equal(heat.indexAt(142.5), 2);
  heat.bins.forEach((bin, i) => {
    assert.equal(heat.indexAt(bin.startM), i);
    if (i) assert.equal(bin.startM, heat.bins[i - 1].endM);
  });
  for (const d of [null, NaN, 12, 142.6]) assert.equal(heat.indexAt(d), -1);
  assert.equal(fixed([0, 5], null).timed, 0);
  assert.equal(fixed([0, 1e6], 0).bins.length, 512);
});
test("paint only original links with valid coordinates and increasing distance", () => {
  const heat = fixed([0, 100], 0.1);
  const path = lap([-1, 1, 5, 8, 11, 45, 51, 60, 55, 72, 81, 91, 101]);
  path.links[3] = false;
  path.samples[9].x = null;
  assert.deepEqual(heatPaths(heat, path), [
    "M1,-1L5,-1M8,-1L11,-1L45,-1L51,-1",
    "M51,-1L60,-1M81,-1L91,-1",
  ]);
  assert.deepEqual(heatPaths(fixed([0, 100], null), path), ["", ""]);
});

test("the strip needs neither braking episodes nor native coordinates", async (t) => {
  for (const variant of ["losses-none", "losses-no-coordinates"]) {
    const { analysis } = await setup(t, variant);
    assert.ok(timeHeatmap(analysis).timed > 0);
  }
});
