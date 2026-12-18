import test from "node:test";
import assert from "node:assert/strict";
import { analysisFixture, duckFile } from "../fixtures/analysis-source.mjs";
import { measuredEvents } from "../../app/data/measured-events.js";

async function pair(mutate = () => {}) {
  const { source } = analysisFixture({
    mutation(p, j) {
      p.samples.forEach((s, i) => {
        const x = i - j * 5;
        s.brake = x >= 100 && x < 120 ? 0.4 : 0;
        s.speedMps = 20 + Math.min(20, Math.abs(x - 125));
        s.throttle = x >= 160 ? 1 : x >= 130 ? 0.5 : 0;
      });
      mutate(p.samples, j);
    },
  });
  await source.open(duckFile());
  await source.comparePair("1", "2");
  return source;
}
test("profile rows supply all five distances and one common delta interval", async () => {
  const source = await pair(),
    analysis = source.analysis;
  const before = structuredClone(analysis.profiles);
  const pairs = measuredEvents(analysis);
  assert.equal(pairs.length, 1);
  const [p] = pairs;
  assert.deepEqual(p.a, {
    startM: 200,
    endM: 240,
    horizonM: 390,
    minSpeedAtM: 250,
    minSpeedMps: 20,
    sustainedThrottleM: 260,
    fullThrottleM: 320,
  });
  assert.equal(p.b.fullThrottleM, 330);
  assert.deepEqual([p.startM, p.endM], [200, 400]);
  assert.equal(p.changeS, analysis.intervalDelta(200, 400));
  assert.ok(p.changeS > 0);
  assert.deepEqual(analysis.profiles, before);
  await source.comparePair("2", "1");
  const [swapped] = measuredEvents(source.analysis);
  assert.deepEqual(swapped.a, p.b);
  assert.equal(swapped.changeS, -p.changeS);
  source.dispose();
});
test("no invented release at missing brake samples or incomplete end", async () => {
  for (const mutate of [
    (s) => (s[110].brake = null),
    (s) => s.slice(100).forEach((p) => (p.brake = 0.5)),
  ]) {
    const source = await pair(mutate);
    assert.deepEqual(measuredEvents(source.analysis), []);
    source.dispose();
  }
});
test("short throttle spike, sub-full pedal and missing speed stay unavailable", async () => {
  const source = await pair((s, j) => {
    for (let i = 0; i < s.length; i++) {
      s[i].speedMps = null;
      s[i].throttle = j === 0 ? (i === 133 ? 0.9 : 0) : i >= 130 ? 0.999 : 0;
    }
  });
  const [p] = measuredEvents(source.analysis);
  assert.equal(p.a.sustainedThrottleM, null);
  assert.equal(p.b.sustainedThrottleM, 260);
  assert.equal(p.a.minSpeedAtM, null);
  assert.equal(p.b.fullThrottleM, null);
  source.dispose();
});
test("missing throttle before full pedal or full pedal beyond exit does not create a crossing", async () => {
  const source = await pair((s, j) => {
    if (!j) s[150].throttle = null;
    else for (let i = 165; i <= 200; i++) s[i].throttle = 0.95;
  });
  const [p] = measuredEvents(source.analysis);
  assert.equal(p.a.fullThrottleM, null);
  assert.equal(p.b.fullThrottleM, null);
  source.dispose();
});
test("ambiguous double braking and unrelated episodes are withheld", async () => {
  for (const starts of [[90, 110], [150]]) {
    const source = await pair((s, j) => {
      if (j === 1)
        s.forEach(
          (p, i) =>
            (p.brake = starts.some((x) => x <= i && i < x + 4) ? 0.5 : 0),
        );
    });
    assert.deepEqual(measuredEvents(source.analysis), []);
    source.dispose();
  }
});
test("time gaps on common window do not synthesize a gain", async () => {
  const source = await pair((s, j) => {
    if (j === 0) s[198].timeS = null;
  });
  const [p] = measuredEvents(source.analysis);
  assert.equal(p.changeS, null);
  source.dispose();
});
