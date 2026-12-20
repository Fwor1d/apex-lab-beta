import test from "node:test";
import assert from "node:assert/strict";
import { createAppStore } from "../../app/core/app-state.js";
import { DemoSource } from "../../app/data/demo-source.js";
import { analyzeRaceLap } from "../../app/race-route.js";
import { trajectoryFixture, duckFile } from "../fixtures/trajectory-source.mjs";

test("race entry uses the existing pair controller and never fabricates a lap", () => {
  const store = createAppStore(new DemoSource());
  assert.equal(analyzeRaceLap(store, "3"), "telemetry");
  assert.equal(store.state.b, 3);
  assert.equal(analyzeRaceLap(store, "1"), "telemetry");
  assert.deepEqual([store.state.a, store.state.b], [3, 1]);
  assert.equal(analyzeRaceLap(store, "123"), null);
});

test("race lap selects B, ineligible laps open only the inspector", async (t) => {
  const f = trajectoryFixture();
  f.summary.laps[2].validation.eligible = false;
  const store = createAppStore(f.source);
  t.after(() => f.source.dispose());
  store.setImportStatus({ phase: "validating" });
  store.setImportStatus({ phase: "importing" });
  await f.source.open(duckFile());
  store.commitImportedSource();
  await new Promise((r) => setImmediate(r));
  assert.equal(analyzeRaceLap(store, "3"), "sessions");
  assert.equal(store.state.selectedLapId, "3");
  assert.equal(store.state.b, "2");
  assert.equal(analyzeRaceLap(store, "1"), "telemetry");
  await new Promise((r) => setImmediate(r));
  assert.equal(store.source.analysis.summary.pair.b, "1");
});
