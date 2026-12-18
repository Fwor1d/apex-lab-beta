import test from "node:test";
import assert from "node:assert/strict";
import { analysisFixture, duckFile } from "../fixtures/analysis-source.mjs";
import { compareSection } from "../../app/data/section-comparison.js";
import { measuredEvents } from "../../app/data/measured-events.js";

async function setup(t, mutate = () => {}) {
  const { source } = analysisFixture({
    mutation(p, j) {
      p.samples.forEach((s, i) => {
        const x = i - 5 * j;
        s.brake = x >= 100 && x < 120 ? 0.5 : 0;
        s.speedMps = 20 + 2 * j + Math.min(20, Math.abs(x - 130) * 0.2);
        s.throttle = x >= 122 ? 0.8 : 0;
        mutate(s, i, j);
      });
    },
  });
  await source.open(duckFile());
  t.after(() => source.dispose());
  await source.comparePair("1", "2");
  return source;
}
test("a single interval determines delta, both exit speeds and minima; onset differs from throttle", async (t) => {
  const source = await setup(t);
  const a = source.analysis;
  const [event] = measuredEvents(a);
  assert.notEqual(event.a.horizonM, event.b.horizonM);
  const r = compareSection(a, event.startM, event.endM);
  assert.deepEqual([r.startM, r.endM], [200, 400]);
  assert.equal(r.changeS, a.intervalDelta(200, 400));
  assert.notEqual(r.a.exitMps, a.sample("1", "speedMps", event.a.horizonM));
  assert.equal(r.a.exitMps, a.sample("1", "speedMps", 400));
  assert.equal(r.b.exitMps, a.sample("2", "speedMps", 400));
  assert.deepEqual([r.a.minSpeedMps, r.b.minSpeedMps], [20, 22]);
  assert.deepEqual([r.a.accelerationM, r.b.accelerationM], [260, 270]);
  assert.notEqual(r.a.accelerationM, event.a.sustainedThrottleM);
  const fractional = compareSection(a, 215.25, 382.75);
  assert.equal(fractional.changeS, a.intervalDelta(215.25, 382.75));
  assert.equal(fractional.b.exitMps, a.sample("2", "speedMps", 382.75));
  await source.comparePair("2", "1");
  const reverse = compareSection(source.analysis, 200, 400);
  assert.deepEqual(reverse.a, r.b);
  assert.equal(reverse.changeS, -r.changeS);
  assert.equal(reverse.exitDifferenceMps, -r.exitDifferenceMps);
});
test("no acceleration claim for a flat line, isolated spike or ongoing rise at entry", async (t) => {
  const { analysis } = await setup(t, (s, i, j) => {
    s.speedMps = j ? 30 + i * 0.05 : i === 150 ? 40 : 30;
  });
  for (const end of [270, 340, 400]) {
    const r = compareSection(analysis, 200, end);
    assert.equal(r.a.accelerationM, null);
    assert.equal(r.b.accelerationM, null);
  }
});
test("incomplete growth, noisy oscillation and missing speed cannot become detected acceleration", async (t) => {
  const { analysis } = await setup(t, (s, i, j) => {
    if (j) s.speedMps = 30 + (i % 2) * 0.05;
    if (!j && i === 148) s.speedMps = null;
  });
  assert.equal(compareSection(analysis, 200, 266).a.accelerationM, null);
  const r = compareSection(analysis, 200, 400);
  assert.equal(r.a.minSpeedMps, null);
  assert.equal(r.a.accelerationM, null);
  assert.equal(r.b.accelerationM, null);
  assert.ok(Number.isFinite(r.changeS));
});
test("no extrapolation at truncated exits, invalid intervals or discontinuous time", async (t) => {
  const { analysis } = await setup(t, (s, i, j) => {
    if (j === 0 && i >= 195) s.speedMps = null;
    if (j === 1 && i === 155) s.timeS = null;
  });
  const r = compareSection(analysis, 200, 400);
  assert.equal(r.changeS, null);
  assert.equal(r.exitDifferenceMps, null);
  assert.equal(r.a.exitMps, null);
  assert.equal(r.b.accelerationM, null);
  assert.equal(r.b.minSpeedMps, null);
  for (const bounds of [
    [200, 200],
    [300, 200],
    [-1, 300],
    [100, 2001],
    [NaN, 400],
  ])
    assert.equal(compareSection(analysis, ...bounds), null);
});
test("sustained speed growth after coasting is independent of pedal input", async (t) => {
  const { analysis } = await setup(t, (s, i) => {
    s.speedMps = 20 + Math.max(0, 120 - i) * 0.3 + Math.max(0, i - 142) * 0.25;
    s.throttle = 0;
  });
  const r = compareSection(analysis, 200, 400);
  assert.equal(r.a.minSpeedAtM, 240);
  assert.equal(r.a.accelerationM, 284);
});
