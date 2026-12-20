import test from "node:test";
import assert from "node:assert/strict";
import {
  PEDAL_POLICY,
  bestLap,
  demoSamples,
  evaluateAttempt,
  measuredTarget,
  practiceTarget,
  sampleAt,
} from "../../app/data/pedal-training.js";
import { lossReview } from "../../app/data/measured-events.js";
import { trajectoryFixture, duckFile } from "../fixtures/trajectory-source.mjs";

const close = (actual, expected) =>
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8,
    actual + " ≠ " + expected,
  );
const target = practiceTarget();

// Piecewise linear press with known crossing times. Every sampling schedule
// retains its four corners, but the hold and ramps use different time steps.
function trace({ step = 0.05, shift = 0, peak = 0.7 } = {}) {
  const anchors = [
    [0, 0],
    [0.5 + shift, 0],
    [0.85 + shift, peak],
    [1.7 + shift, peak],
    [2.5 + shift, 0],
    [3, 0],
  ];
  const samples = [];
  for (let i = 1; i < anchors.length; i++) {
    const [a, start] = anchors[i - 1],
      [b, end] = anchors[i];
    const n = Math.ceil((b - a) / step);
    for (let j = 0; j < n; j++)
      samples.push({
        t: a + ((b - a) * j) / n,
        value: start + ((end - start) * j) / n,
      });
  }
  return [...samples, { t: 3, value: 0 }];
}

test("common onset, interpolated release, signed peak and signed delay retain the cue clock", () => {
  assert.equal(target.kind, "practice");
  close(target.peak, 0.7);
  close(target.onsetS, 0.5 + 0.35 / 7);
  close(target.releaseS, 2.5 - 0.8 * (0.05 / 0.7));
  for (const step of [0.006, 0.017, 0.053, 0.134]) {
    for (const shift of [-0.12, 0, 0.2]) {
      const score = evaluateAttempt(target, trace({ step, shift }));
      assert.equal(score.ok, true);
      close(score.releaseDeltaS, shift);
      close(score.onsetS, target.onsetS + shift);
      close(score.peakDeltaPP, 0);
      assert.equal(score.repeatabilityPP, null);
    }
    const score = evaluateAttempt(target, trace({ step, peak: 0.62 }));
    close(score.peakDeltaPP, -8);
    close(score.releaseS, 2.5 - 0.8 * (0.05 / 0.62));
  }
});

test("incomplete coverage, missing values, invalid time and extra presses never produce a score", () => {
  const base = target.samples;
  const change = (i, value) =>
    base.map((s, k) => (k === i ? { ...s, value } : s));
  for (const samples of [
    [],
    base.slice(20),
    base.slice(0, -20),
    base.filter(({ t }) => t <= 1 || t >= 1.2),
    change(160, null),
    change(160, 1.3),
    change(160, -0.01),
    change(160, NaN),
    base.map((s, i) => (i === 70 ? { ...s, t: 0.69 } : s)),
    base.map((s) => ({ ...s, value: 0 })),
    base.map((s) => ({ ...s, value: Math.min(0.09, s.value) })),
    base.map((s) => ({ ...s, value: s.t < 0.7 ? 0.7 : s.value })),
    base.map((s) => ({ ...s, value: s.t > 2.2 ? 0.1 : s.value })),
    base.map((s) => ({ ...s, value: s.t > 1 && s.t < 1.5 ? 0 : s.value })),
    base.map((s) => ({ ...s, value: s.t > 2.7 && s.t < 2.85 ? 0.6 : s.value })),
    base.map((s) => ({ ...s, value: s.t >= 1.97 && s.t <= 2 ? 0.25 : 0 })),
  ]) {
    const result = evaluateAttempt(target, samples);
    assert.equal(result.ok, false);
    assert.ok(result.reason);
    assert.equal(result.record, undefined);
    assert.equal(result.peakDeltaPP, undefined);
  }
  const bounce = base.map((s) => ({
    ...s,
    value: s.t >= 0.2 && s.t <= 0.22 ? 0.5 : s.value,
  }));
  close(evaluateAttempt(target, bounce).onsetS, target.onsetS);
});

test("linear sampling refuses extrapolation or interpolation across a hole", () => {
  const samples = [
    { t: 0, value: 0.2 },
    { t: 0.1, value: 0.8 },
    { t: 0.4, value: 0.1 },
  ];
  close(sampleAt(samples, 0.05), 0.5);
  for (const t of [-1, 0.2, 0.45, NaN, Infinity])
    assert.equal(sampleAt(samples, t), null);
  close(sampleAt(samples, 0.4), 0.1);
  assert.equal(
    sampleAt(
      [
        { t: 0, value: 0 },
        { t: 0.1, value: null },
      ],
      0.05,
    ),
    null,
  );
});

test("last five comparable signals use time-integrated population spread, including differences in release", () => {
  assert.equal(PEDAL_POLICY.runs, 5);
  const history = [];
  let score;
  for (const [i, peak] of [0.5, 0.6, 0.7, 0.8, 0.9].entries()) {
    const attempt = trace({ step: [0.02, 0.09, 0.013, 0.031, 0.077][i], peak });
    score = evaluateAttempt(target, attempt, history);
    assert.equal(score.count, i + 1);
    if (i < 4) assert.equal(score.repeatabilityPP, null);
    history.push(score.record);
    history.push({ ...score.record, key: "other-course" });
    attempt[0].value = 1;
    assert.equal(score.record.samples[0].value, 0);
  }
  const integral = (0.35 + 0.8) / 3 + 0.85;
  close(score.repeatabilityPP, 100 * Math.sqrt((0.02 * integral) / 3));
  for (let i = 0; i < 5; i++) {
    score = evaluateAttempt(target, trace({ step: 0.01 * (i + 1) }), history);
    history.push(score.record);
  }
  assert.equal(score.count, 5);
  close(score.repeatabilityPP, 0);
  assert.ok(
    evaluateAttempt(target, trace({ shift: 0.1 }), history).repeatabilityPP >
      0.1,
  );
});

async function session(t, variant = "losses-mixed", profileMutation) {
  const fixture = trajectoryFixture({ variant, profileMutation });
  const source = fixture.source;
  await source.open(duckFile());
  t.after(() => source.dispose());
  await source.comparePair("1", "2");
  return source;
}

test("the faster lap is chosen per section, including after A/B swap, never by whole-lap time", async (t) => {
  const source = await session(t);
  const { episodes, losses } = lossReview(source.analysis);
  const loss = losses[0],
    gain = episodes.find((e) => e.changeS < 0);
  assert.ok(loss && gain);
  const a = source.analysis;
  assert.equal(bestLap(a, loss.startM, loss.endM), "1");
  assert.equal(bestLap(a, gain.startM, gain.endM), "2");
  const actual = measuredTarget(a, loss);
  assert.equal(actual.kind, "recorded");
  assert.equal(actual.synthetic, true);
  assert.equal(actual.lapId, "1");
  assert.equal(measuredTarget(a, gain).lapId, "2");
  assert.equal(measuredTarget(a, { ...loss, lapId: "3" }), null);
  assert.equal(measuredTarget(a, { ...loss, lapId: "2" }), null);
  const selected = measuredTarget(a, { ...loss, lapId: "1" });
  assert.equal(selected.key, actual.key);
  await source.comparePair("2", "1");
  const swapped = measuredTarget(source.analysis, loss);
  assert.equal(swapped.lapId, "1");
  assert.notEqual(swapped.key, actual.key);
  assert.deepEqual(swapped.samples, actual.samples);
});

test("training curve is sampled directly from the chosen profile without map coordinates", async (t) => {
  const source = await session(t, "losses-no-coordinates");
  const a = source.analysis,
    loss = lossReview(a).losses[0];
  const curve = measuredTarget(a, loss);
  const profile = a.profiles[curve.lapId];
  const firstPressed = profile.samples.findIndex(
    (s) => s.distanceM >= loss.startM && s.brake >= 0.1,
  );
  const offset = firstPressed - curve.samples.findIndex((s) => s.value >= 0.1);
  assert.ok(offset >= 0);
  for (const [i, p] of curve.samples.entries()) {
    close(
      p.t,
      profile.samples[i + offset].timeS - profile.samples[offset].timeS,
    );
    close(p.value, profile.samples[i + offset].brake);
  }
  const sim = demoSamples(curve, 0);
  const score = evaluateAttempt(curve, sim);
  assert.equal(score.ok, true);
  // A sharp 10 ms falling edge changes the interpolated release when the gain changes.
  close(
    score.releaseDeltaS,
    0.06 + 0.01 * 0.05 * (1 / 0.65 - 1 / (0.1 + (0.65 - 0.1) * 0.93)),
  );
  assert.ok(score.peakDeltaPP < 0);
  for (let i = 0; i < 5; i++)
    assert.equal(evaluateAttempt(target, demoSamples(target, i)).ok, true);
});

test("missing brake, clipped press, incompatible boundaries and insufficient delta evidence never create an LMU target", async (t) => {
  const source = await session(t, "losses");
  const a = source.analysis,
    section = lossReview(a).losses[0];
  const loss = { ...section, lapId: "1" };
  assert.equal(measuredTarget(null, loss), null);
  assert.equal(measuredTarget(a, null), null);
  assert.equal(measuredTarget(a, { ...loss, startM: -1 }), null);
  assert.equal(measuredTarget(a, { ...loss, endM: loss.startM + 10 }), null);
  assert.equal(measuredTarget(a, { ...loss, startM: loss.startM + 5 }), null);
  assert.equal(measuredTarget(a, { ...loss, endM: loss.endM + 200 }), null);
  for (const diff of [0, 0.0004, -0.0004, NaN, null]) {
    const tied = { ...a, intervalDelta: () => diff };
    assert.equal(measuredTarget(tied, section), null);
    assert.equal(measuredTarget(tied, loss), null);
  }
  const noBrake = await session(t, "losses", (profile, i) => {
    if (!i) {
      profile.channels.brake.status = "missing";
      for (const s of profile.samples) s.brake = null;
    }
  });
  assert.equal(measuredTarget(noBrake.analysis, loss), null);
  const drop = await session(t, "losses", (profile, i) => {
    if (!i)
      profile.samples.find((s) => s.distanceM > loss.startM + 10).brake = null;
  });
  assert.equal(measuredTarget(drop.analysis, loss), null);
  const gap = await session(t, "losses", (profile, i) => {
    if (!i)
      profile.samples.find((s) => s.distanceM > loss.startM + 10).timeS = null;
  });
  assert.equal(measuredTarget(gap.analysis, loss), null);
});
