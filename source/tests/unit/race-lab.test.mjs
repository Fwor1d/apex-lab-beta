import test from "node:test";
import assert from "node:assert/strict";
import { raceModel, planRace } from "../../app/data/race-lab.js";
import { recordingDescriptor } from "../../app/data/recording-source.js";
import { summary } from "../fixtures/session-summary.mjs";
import { DemoSource } from "../../app/data/demo-source.js";

function fixture(times) {
  const descriptor = structuredClone(recordingDescriptor(summary()));
  descriptor.laps = times.map((time, i) => {
    const lap = structuredClone(descriptor.laps[1]);
    lap.id = String(i + 1);
    Object.assign(lap.validation, {
      lapNumber: i + 1,
      recordedTimeS: time,
      startDerivedFromLapTime: i === 0,
    });
    return lap;
  });
  return descriptor;
}

const strategy = {
  mode: "laps",
  laps: 6,
  fuelL: 5.5,
  burnL: 2.7,
  highBurnL: 2.8,
  tankL: 16,
  reserveL: 1,
  pitLossS: 22,
  paceS: 80,
};

test("DEMO links the original laps and keeps refuelling and gaps out of fuel statistics", () => {
  const demo = new DemoSource();
  const result = raceModel(demo.descriptor);
  assert.equal(result.demo, true);
  assert.equal(result.stints.length, 2);
  assert.equal(result.comparable, true);
  for (const id of [1, 2, 3])
    assert.equal(result.laps[id - 1].timeS, demo.duration(id));
  assert.equal(result.pits[0].kind, "confirmed");
  assert.ok(result.laps[3].inLap && result.laps[4].outLap);
  assert.equal(result.laps[4].refuel, true);
  assert.equal(result.laps[4].burnL, null);
  const later = result.stints[1];
  assert.deepEqual(
    later.fuelUsed.map((l) => l.number),
    [6, 7, 10, 11, 12],
  );
  assert.ok(Math.abs(later.burnL - 2.688) < 1e-12);
  assert.equal(later.highBurnL, 2.75);
  assert.equal(later.medianS, 86.04);
  assert.equal(later.lastFuelL, 22.1);
  assert.equal(result.laps[7].fuelEndL, null);
  assert.equal(result.laps[8].burnL, null);
  assert.equal(result.laps[8].included, true);
  const edited = raceModel(demo.descriptor, { excluded: ["9"] });
  assert.equal(edited.stints[1].burnL, later.burnL);
  assert.notEqual(edited.stints[1].medianS, later.medianS);
  const noLevels = raceModel(demo.descriptor, { excluded: [6, 7, 10, 11, 12] });
  assert.equal(noLevels.stints[1].burnL, null);
  assert.equal(noLevels.stints[1].highBurnL, null);
  assert.equal(noLevels.stints[1].used.length, 2);
});

test("pace uses chronological halves and linear quartiles, with no synthetic estimates for small samples", () => {
  const d = fixture([90, 92, 140, 88, 89]);
  const all = raceModel(d).stints[0];
  assert.equal(all.medianS, 90);
  assert.equal(all.spreadS, 3);
  assert.equal(all.changeS, -2.5);
  const one = raceModel(d, { excluded: [1, 2, 4, 5] }).stints[0];
  assert.equal(one.medianS, 140);
  assert.equal(one.spreadS, null);
  assert.equal(one.changeS, null);
  const empty = raceModel(d, { excluded: [1, 2, 3, 4, 5] }).stints[0];
  for (const key of [
    "changeS",
    "spreadS",
    "medianS",
    "burnL",
    "highBurnL",
    "lastFuelL",
  ])
    assert.equal(empty[key], null, key);
  const missing = raceModel({ ...d, laps: [] });
  assert.deepEqual(missing.stints, []);
  assert.deepEqual(missing.laps, []);
});

test("In Pits must be a bounded run on consecutive laps; a drive-through does not certify a stop", () => {
  const d = fixture([92, 110, 93, 94, 96, 97, 98]);
  d.laps[1].validation.pit = true;
  const single = raceModel(d);
  assert.equal(single.pits[0].kind, "estimated");
  assert.equal(single.pits[0].confirmed, false);
  assert.equal(single.laps[1].inLap, false);
  assert.equal(single.laps[2].outLap, false);
  d.laps[2].validation.pit = true;
  const consecutive = raceModel(d);
  assert.equal(consecutive.pits.length, 1);
  assert.equal(consecutive.pits[0].after, "2");
  assert.equal(consecutive.laps[1].inLap, true);
  assert.equal(consecutive.laps[2].outLap, true);
  const moved = raceModel(d, { pits: new Set(["4"]) });
  assert.equal(moved.pits[0].kind, "manual");
  assert.equal(moved.laps[3].inLap, true);
  assert.equal(moved.laps[4].outLap, true);
  assert.equal(moved.laps[1].included, false);
  assert.equal(moved.laps[1].pit, true);
  assert.equal(raceModel(d, { pits: [] }).stints.length, 1);
  assert.equal(raceModel(d).pits[0].after, "2");
  d.laps[0].validation.pitStateKnown = false;
  assert.equal(raceModel(d).pits.length, 0);
  d.laps[0].validation.pitStateKnown = true;
  d.laps[3].validation.lapNumber = 10;
  assert.equal(raceModel(d).pits.length, 0);
});

test("car, layout and session mismatches cannot enter the comparison or pollute a median", () => {
  const model = (d) => raceModel(d, { pits: [3] });
  const fixtureLaps = () => fixture([89, 90, 120, 115, 91, 92]);
  assert.equal(model(fixtureLaps()).comparable, true);
  for (const key of ["track", "layout", "car", "carClass"]) {
    const d = fixtureLaps();
    d.laps[1].metadata = { ...d.metadata, [key]: "Different" };
    assert.equal(model(d).comparable, false, key);
    assert.equal(model(d).stints[0].medianS, 89, key);
    delete d.laps[1].metadata;
    d.metadata[key] = null;
    assert.equal(model(d).comparable, false, key);
  }
  const changed = fixtureLaps();
  changed.laps[4].sessionId = "different";
  assert.equal(model(changed).comparable, false);
  assert.equal(model(changed).laps[4].included, false);
  const bad = fixtureLaps();
  bad.laps[0].certified_valid = false;
  bad.laps[1].source_verified = false;
  bad.laps[4].validation.lapSequenceContinuous = false;
  bad.laps[5].validation.timingAgreement = false;
  assert.equal(
    model(bad).laps.some((l) => l.included),
    false,
  );
  assert.equal(model(bad).laps[4].complete, false);
});

test("refill cannot rescue an unreachable pit; capacity can fail for fuel or for the requested finish reserve alone", () => {
  const { scenarios } = planRace(strategy);
  const two = scenarios[2];
  assert.equal(two.normal.status, "ok");
  assert.ok(Math.abs(two.normal.fillL - 11.7) < 1e-10);
  assert.equal(two.normal.finishL, 1);
  assert.equal(two.normal.totalS, 502);
  assert.equal(two.high.status, "unreachable");
  assert.equal(two.high.fillL, null);
  assert.equal(two.high.totalS, null);
  const now = scenarios[0].normal;
  assert.equal(now.status, "capacity");
  assert.equal(now.finishL, null);
  const reserve = planRace({ ...strategy, tankL: 17 }).scenarios[0].normal;
  assert.equal(reserve.status, "capacity");
  assert.ok(Math.abs(reserve.finishL - 0.8) < 1e-10);
  assert.ok(Math.abs(reserve.shortfallL - 0.2) < 1e-10);
  const dry = planRace({ ...strategy, fuelL: 0, tankL: 20 }).scenarios;
  assert.equal(dry[0].normal.reach, true);
  assert.equal(dry[1].normal.reach, false);
});

test("missing units, implausible fuel input and invalid horizons suppress every forecast", () => {
  for (const [key, x] of [
    ["fuelL", null],
    ["fuelL", 20],
    ["fuelL", NaN],
    ["tankL", Infinity],
    ["burnL", 0],
    ["highBurnL", 2],
    ["reserveL", -1],
    ["reserveL", 18],
    ["pitLossS", -5],
    ["pitLossS", null],
    ["laps", 1.3],
    ["laps", 0],
    ["mode", "other"],
  ]) {
    const plan = planRace({ ...strategy, [key]: x });
    assert.ok(plan.error, key);
    assert.equal(plan.scenarios.length, 0, key);
  }
  const timed = planRace({
    ...strategy,
    mode: "time",
    minutes: 8,
    paceS: 80,
    tankL: 17.5,
  });
  assert.equal(timed.laps, 6);
  assert.equal(timed.scenarios[0].normal.status, "ok");
  assert.equal(timed.scenarios[0].extra.status, "capacity");
});

test("10,000-lap sessions retain stable identity and exact counts after moving boundaries", () => {
  const n = 10000;
  const d = fixture(Array.from({ length: n }, (_, i) => 90 + (i % 5)));
  const result = raceModel(d, {
    pits: Array.from({ length: 99 }, (_, i) => (i + 1) * 100),
    excluded: [37, 9000],
  });
  assert.equal(result.stints.length, 100);
  assert.equal(result.stints.at(-1).laps.at(-1).id, String(n));
  assert.equal(
    result.stints.reduce((s, st) => s + st.used.length, 0),
    n - 2 * 99 - 1,
  );
  assert.equal(result.stints[37].medianS, 92);
});
