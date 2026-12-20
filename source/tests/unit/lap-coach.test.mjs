import test from "node:test";
import assert from "node:assert/strict";
import { coachFor, evidenceLabel, MIN_RUNS } from "../../app/data/lap-coach.js";
import { lossReview } from "../../app/data/measured-events.js";
import { reportBody } from "../../app/session-report.js";
import { coachHTML } from "../../app/lap-coach.js";
import { trajectoryFixture, duckFile } from "../fixtures/trajectory-source.mjs";

async function session(t, factors, edit = () => {}, beforeCall) {
  const f = trajectoryFixture({ variant: "losses", beforeCall });
  const base = f.profiles[0];
  f.profiles.length = f.summary.laps.length = 2;
  for (const [j, factor] of factors.entries()) {
    const p = structuredClone(base);
    p.provenance.lapId = String(j + 3);
    const lap = structuredClone(f.summary.laps[0]);
    lap.lapId = p.provenance.lapId;
    for (const s of p.samples) {
      s.timeS *= factor;
      s.brake = null; // No matching landmarks: still evaluate the exact original boundaries.
    }
    p.lapMetadata.recordedTimeS *= factor;
    f.profiles.push(p);
    f.summary.laps.push(lap);
  }
  edit(f);
  await f.source.open(duckFile());
  t.after(() => f.source.dispose());
  await f.source.comparePair("1", "2");
  return f;
}

test("fixed A, original windows and unique comparable laps: 3 out of 5 repeat", async (t) => {
  const { source, client } = await session(t, [1.1, 0.9, 1.02, 0.95]);
  const active = source.analysis,
    ranked = lossReview(active).losses;
  const [rows, again] = await Promise.all([coachFor(source), coachFor(source)]);
  assert.equal(again, rows);
  assert.equal(source.analysis, active);
  assert.equal(rows.length, 3);
  assert.deepEqual(
    client.calls.filter((c) => c.action === "compare").map((c) => c.a),
    ["1", "1", "1", "1", "1"],
  );
  for (const [i, row] of rows.entries()) {
    assert.equal(row.startM, ranked[i].startM);
    assert.equal(row.endM, ranked[i].endM);
    assert.equal(row.changeS, ranked[i].changeS);
    assert.match(row.evidence, /3 из 5.*повторяется/);
    assert.match(row.fact, /A .+км\/ч \/ B .+км\/ч/);
    assert.doesNotMatch(row.action, /тормоз|шин|из-за/);
  }
  const state = {
    loaded: true,
    source: source.descriptor,
    analysisStatus: active.summary,
    pair: active.summary.pair,
    nativeReview: {},
  };
  const body = reportBody(state, active, "", rows);
  assert.ok(body.includes(coachHTML(rows)));
  assert.doesNotMatch(body, /data-priority|fixture-session|<script/);
});

test("one episode, insufficient sample, minimum, majority and tied samples", async (t) => {
  assert.equal(MIN_RUNS, 3);
  for (const [factors, expected] of [
    [[], /по двум кругам.*Недостаточно/],
    [[1.1], /2 из 2.*Недостаточно/],
    [[0.9, 1], /1 из 3.*Разовый/],
    [[0.9, 1.1], /2 из 3.*повторяется/],
    [[0.9, 1.1, 1], /2 из 4.*Нет устойчивого/],
  ]) {
    const { source } = await session(t, factors);
    const rows = await coachFor(source);
    assert.equal(rows.length, 3);
    assert.match(rows[0].evidence, expected);
  }
  assert.doesNotMatch(evidenceLabel(3, 3, false), /повторяется/);
});

test("another recording, variant, session, invalid lap and partial sections cannot inflate the count", async (t) => {
  const { source, client } = await session(t, Array(7).fill(1.05), (f) => {
    f.profiles[2].provenance.sha256 = "b".repeat(64);
    f.profiles[3].context.layoutId = "another";
    f.profiles[4].provenance.sessionId = "another";
    f.profiles[5].context.circuitId = "elsewhere";
    f.summary.laps[6].validation.eligible = false;
    for (const p of f.profiles[7].samples)
      if (p.distanceM > 300 && p.distanceM < 320) p.timeS = null;
    f.profiles[8].provenance.distanceBasis = "different";
  });
  const rows = await coachFor(source);
  assert.equal(rows[0].total, 1);
  assert.equal(rows[1].total, 2);
  assert.ok(rows.every((r) => r.evidence.includes("Недостаточно")));
  assert.ok(!client.calls.some((c) => c.action === "profile" && c.a === "7"));
});

test("missing speed on the common exit uses a measured delta and never zero-fills", async (t) => {
  const { source } = await session(t, [], (f) => {
    for (const row of f.profiles[1].samples)
      if (row.distanceM > 480 && row.distanceM < 510) row.speedMps = null;
  });
  const rows = await coachFor(source);
  assert.ok(rows.length);
  assert.equal(rows[0].channel, "delta");
  assert.doesNotMatch(rows[0].fact, /км|NaN|undefined/);
  assert.match(rows[0].fact, /Δ B − A/);
});

test("stale comparison is discarded after changing the active pair", async (t) => {
  let start, release;
  const wait = new Promise((r) => (release = r));
  const started = new Promise((r) => (start = r));
  const { source } = await session(
    t,
    [1.1, 1.2],
    undefined,
    async (action, args) => {
      if (action === "profile" && args.a === "3") {
        start();
        await wait;
      }
    },
  );
  const pending = coachFor(source);
  await started;
  await source.comparePair("2", "1");
  release();
  assert.deepEqual(await pending, []);
  assert.deepEqual(await coachFor(source), []);
});
