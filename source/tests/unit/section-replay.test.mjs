import test from "node:test";
import assert from "node:assert/strict";
import { trajectoryFixture, duckFile } from "../fixtures/trajectory-source.mjs";
import { createAppStore } from "../../app/core/app-state.js";
import { DemoSource } from "../../app/data/demo-source.js";
import { tangent } from "../../app/section-replay.js";
const tick = () => new Promise((r) => setImmediate(r));
async function setup(t, variant = "losses-mixed") {
  const { source } = trajectoryFixture({ variant });
  const store = createAppStore(source);
  t.after(() => source.dispose());
  store.setImportStatus({ phase: "validating" });
  store.setImportStatus({ phase: "importing" });
  await source.open(duckFile());
  store.commitImportedSource();
  await tick();
  return store;
}
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + " != " + b);
test("one elapsed timer, independent lap paths, pause and seek, both finish", async (t) => {
  const store = await setup(t),
    s = store.state;
  assert.ok(store.startReplay(1200, 1550));
  assert.deepEqual([s.cursorM, s.replay.aM], [1200, 1200]);
  s.playing = true;
  s.rate = 2;
  store.advance(0.1);
  close(s.replay.elapsedS, 0.2);
  close(s.replay.aM, 1220);
  close(s.replay.bM, 1200 + 200 / 11.5);
  close(s.cursorM, s.replay.bM);
  s.playing = false;
  assert.equal(store.advance(0.05), false);
  close(s.replay.elapsedS, 0.2);
  store.seekDistance(1400);
  close(s.replay.elapsedS, 2.3);
  close(s.replay.aM, 1430);
  store.seekTime(s.replay.bStartS + 1);
  close(s.replay.aM, 1300);
  assert.equal(store.seekReplay(-0.2), false);
  assert.ok(store.seekReplay(3.55));
  assert.ok(s.replay.aDone && !s.replay.bDone);
  s.playing = true;
  for (let i = 0; i < 5; i++) store.advance(0.1);
  assert.equal(s.playing, false);
  assert.equal(s.replay.aM, s.replay.bM);
  assert.equal(s.cursorM, 1550);
  s.playing = true;
  assert.equal(s.cursorM, 1200);
  store.setAnalysisRange(800, 1500);
  assert.equal(s.replay, null);
  assert.equal(s.playing, false);
});
test("B can arrive first. Pair and session changes discard timing", async (t) => {
  const store = await setup(t),
    s = store.state;
  store.startReplay(300, 600);
  store.seekReplay(2.9);
  assert.ok(s.replay.bDone && !s.replay.aDone);
  assert.equal(s.cursorM, 600);
  close(s.replay.aM, 590);
  store.selectPair(s.b, s.a);
  assert.equal(s.replay, null);
  await tick();
  store.startReplay(300, 600);
  store.seekReplay(2.9);
  assert.ok(s.replay.aDone);
  store.setSource(new DemoSource());
  assert.equal(s.replay, null);
  assert.equal(store.startReplay(1, 2), false);
});
test("unavailable coordinates allow graph replay, gaps in either clock forbid it", async (t) => {
  const store = await setup(t, "losses-no-coordinates");
  await store.loadTrajectory();
  assert.equal(store.state.spatialStatus.pairAvailable, false);
  assert.equal(store.startReplay(100, 300), true);
  assert.equal(store.seekDistance(500), true);
  assert.equal(store.state.replay, null);
  const partial = await setup(t, "losses-partial");
  assert.equal(partial.startReplay(420, 520), false);
  assert.equal(partial.startReplay(100, 200), true);
});
test("no heading through a broken trajectory link", () => {
  const samples = [
    { x: 0, y: 0, timeS: 1 },
    { x: 1, y: 0, timeS: 2 },
    { x: 1, y: 9, timeS: 3 },
  ];
  const lap = { samples, links: [false, true, false] };
  assert.equal(tangent(lap, samples[1]), 0);
  assert.equal(tangent(lap, samples[2]), null);
});
