import test from "node:test";
import assert from "node:assert/strict";
import { planRace, raceModel } from "../../app/data/race-lab.js";
import { recordingDescriptor } from "../../app/data/recording-source.js";
import { summary } from "../fixtures/session-summary.mjs";

const base = {
  mode: "laps",
  laps: 6,
  paceS: 83,
  pitLossS: 37.5,
  tankL: 24.5,
  fuelL: 6.2,
  burnL: 3.1,
  highBurnL: 3.5,
  reserveL: 0.6,
};

function near(value, expected, context) {
  if (expected === null) return assert.equal(value, null, context);
  assert.ok(
    Number.isFinite(value) && Math.abs(value - expected) < 1e-9,
    `${context}: got ${value}, expected ${expected}`,
  );
}

// Independent oracle: drive lap by lap with exact decilitres, then try every
// possible pump amount in order, stopping at the smallest that keeps reserve.
// No calls to the model's strategy or rounding functions.
function verifyFuel(out, policy, laps, delay, rate) {
  const label = [
    laps,
    delay,
    policy.tankL,
    policy.fuelL,
    rate,
    policy.reserveL,
  ].join("/");
  const capacity = Math.round(policy.tankL * 10);
  const reserve = Math.round(policy.reserveL * 10);
  const burn = Math.round(rate * 10);
  let fuel = Math.round(policy.fuelL * 10);
  let left = laps;
  for (let i = 0; i < delay && left > 0; i++) {
    fuel -= burn;
    left--;
  }
  assert.equal(out.reach, fuel >= 0, label);
  assert.equal(out.laps, laps, label);
  assert.equal(out.delay, delay, label);
  assert.equal(out.burnL, rate, label);
  if (fuel < 0) {
    assert.equal(out.status, "unreachable", label);
    near(out.shortfallL, -fuel / 10, label);
    for (const key of ["arrivalL", "fillL", "finishL", "costS", "totalS"])
      assert.equal(out[key], null, label + " " + key);
    return;
  }
  near(out.arrivalL, fuel / 10, label + " arrival");
  const limit = left ? capacity - fuel : 0;
  let fill = 0;
  let end;
  while (true) {
    end = fuel + fill;
    for (let i = 0; i < left; i++) end -= burn;
    if (end >= reserve || fill === limit) break;
    fill++;
  }
  const cost = left ? policy.pitLossS : 0;
  const status = !left ? "finished" : end < reserve ? "capacity" : "ok";
  assert.equal(out.status, status, label);
  near(out.fillL, fill / 10, label + " fill");
  near(out.finishL, end < 0 ? null : end / 10, label + " at flag");
  near(out.shortfallL, Math.max(0, reserve - end) / 10, label + " deficit");
  near(out.costS, cost, label + " pit loss");
  near(
    out.totalS,
    end < 0 || policy.paceS == null ? null : laps * policy.paceS + cost,
    label + " time",
  );
}

test("strategy agrees with a discrete fuel ledger over exact thresholds, impossible stops and no-stop finishes", () => {
  const observed = new Set();
  for (const tankL of [8.3, 24.5]) {
    for (const laps of [1, 2, 3, 4, 7, 12]) {
      for (const reserveL of [0, 0.2, 1.5]) {
        for (const fuelL of [0, 2.6, 2.7, 5.4, 6.2, tankL]) {
          const policy = {
            ...base,
            tankL,
            laps,
            reserveL,
            fuelL,
            burnL: 2.7,
            highBurnL: 3.1,
          };
          const result = planRace(policy);
          assert.equal(result.error, null);
          assert.deepEqual(
            result.scenarios.map((p) => p.delay),
            [0, 1, 2],
          );
          for (const s of result.scenarios) {
            verifyFuel(s.normal, policy, laps, s.delay, policy.burnL);
            verifyFuel(s.high, policy, laps, s.delay, policy.highBurnL);
            assert.equal(s.extra, null);
            assert.equal(s.extraHigh, null);
            observed.add(s.normal.status);
          }
        }
      }
    }
  }
  assert.deepEqual(
    observed,
    new Set(["finished", "ok", "unreachable", "capacity"]),
  );
});

test("timed horizon: 8.3 min is exactly six 83 s laps, seventh-lap sensitivity is independent", () => {
  for (const [minutes, laps] of [
    [8.2, 6],
    [8.3, 6],
    [8.4, 7],
  ]) {
    const policy = { ...base, mode: "time", laps: null, minutes };
    const result = planRace(policy);
    assert.equal(result.error, null);
    assert.equal(result.laps, laps);
    assert.equal(result.scenarios.length, 3);
    for (const s of result.scenarios) {
      verifyFuel(s.normal, policy, laps, s.delay, policy.burnL);
      verifyFuel(s.high, policy, laps, s.delay, policy.highBurnL);
      verifyFuel(s.extra, policy, laps + 1, s.delay, policy.burnL);
      verifyFuel(s.extraHigh, policy, laps + 1, s.delay, policy.highBurnL);
    }
  }
});

test("missing pace still permits a lap-count fuel analysis, but never a fabricated race duration", () => {
  const policy = { ...base, paceS: null };
  const result = planRace(policy);
  assert.equal(result.error, null);
  assert.equal(result.scenarios.length, 3);
  for (const s of result.scenarios)
    verifyFuel(s.normal, policy, base.laps, s.delay, base.burnL);
  const timed = planRace({ ...policy, mode: "time", minutes: 10 });
  assert.ok(timed.error);
  assert.deepEqual(timed.scenarios, []);
});

function importedSession() {
  const fixture = summary();
  fixture.laps = [
    null,
    92,
    91,
    125,
    101,
    148,
    157,
    94,
    null,
    96,
    92,
    95,
    null,
  ].map((time, n) => {
    const lap = structuredClone(fixture.laps[1]);
    lap.lapId = String(n);
    const pit = n === 5 || n === 6 ? true : n === 8 ? null : false;
    const completed = n !== 12;
    const valid = Number.isFinite(time) && pit === false;
    Object.assign(lap.validation, {
      lapNumber: n,
      recordedTimeS: time,
      completed,
      pit,
      eligible: valid,
      timingAgreement: time !== null,
      lapSequenceContinuous: completed,
      startDerivedFromLapTime: false,
      status:
        n === 0 || !completed
          ? "неполная запись"
          : pit
            ? "пит / outlap"
            : valid
              ? "время подтверждено · без пит-лейна"
              : "пит-состояние не установлено",
    });
    if (pit === null) lap.validation.pitStateKnown = false;
    lap.certified_valid = valid;
    return lap;
  });
  return recordingDescriptor(fixture);
}

test("real summary keeps uncertain boundaries, lap identity and missing fuel through exclusions", () => {
  const descriptor = importedSession();
  const model = raceModel(descriptor);
  assert.equal(model.demo, false);
  assert.equal(model.pits.length, 1);
  assert.equal(model.pits[0].kind, "estimated");
  assert.equal(model.stints.length, 2);
  assert.equal(model.laps[0].complete, false);
  assert.equal(model.laps.at(-1).complete, false);
  assert.equal(model.laps[8].pit, null);
  assert.equal(model.laps[8].included, false);
  assert.equal(model.laps[8].timeS, null);
  for (const lap of model.laps) {
    assert.equal(lap.fuelStartL, null);
    assert.equal(lap.fuelEndL, null);
    assert.equal(lap.burnL, null);
  }
  const ids = (m) =>
    m.stints.flatMap((stint) => stint.used.map((lap) => lap.id));
  assert.deepEqual(ids(model), ["1", "2", "3", "4", "7", "9", "10", "11"]);
  assert.equal(model.stints[0].medianS, 96.5);
  assert.equal(model.stints[1].medianS, 94.5);
  const edited = raceModel(descriptor, { excluded: ["3"] });
  assert.deepEqual(
    ids(edited),
    ids(model).filter((id) => id !== "3"),
  );
  assert.equal(edited.stints[0].medianS, 92);
  assert.equal(edited.laps[3].timeS, 125);
  assert.deepEqual(edited.pits, model.pits);
  assert.deepEqual(edited.stints[1], model.stints[1]);
  assert.deepEqual(raceModel(descriptor, { excluded: [] }), model);
});
