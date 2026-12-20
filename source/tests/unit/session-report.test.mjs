import test from "node:test";
import assert from "node:assert/strict";
import { reportBody, reportDocument } from "../../app/session-report.js";
import { trajectoryFixture, duckFile } from "../fixtures/trajectory-source.mjs";
import { lossReview } from "../../app/data/measured-events.js";
import { sectionTimeLabel } from "../../app/native-events.js";

async function setup(t, variant = "losses") {
  const { source } = trajectoryFixture({ variant });
  t.after(() => source.dispose());
  await source.open(duckFile());
  await source.comparePair("1", "2");
  const { analysis } = source;
  const state = {
    loaded: true,
    source: source.descriptor,
    pair: analysis.summary.pair,
    analysisStatus: analysis.summary,
    nativeReview: {},
  };
  return { state, analysis, source };
}

test("summary contains only the displayed pair and the five existing ranked cards", async (t) => {
  const { state, analysis } = await setup(t);
  const review = lossReview(analysis);
  state.nativeReview.selection = review.losses[2];
  const body = reportBody(state, analysis);
  const html = reportDocument(body);
  assert.match(html, /TEST · синтетические данные/);
  assert.equal(body.match(/class="sr-card"/g).length, 5);
  assert.match(body, /Потеря №3 · Выбранный участок/);
  let offset = 0;
  for (const [i, loss] of review.losses.entries()) {
    const rank = body.indexOf("Потеря №" + (i + 1), offset);
    assert.ok(rank > offset);
    offset = body.indexOf(sectionTimeLabel(loss.changeS), rank);
    assert.ok(offset > rank);
  }
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(
    html,
    /<script|<iframe|<img|<form|<link|https?:|\.duckdb|fixture-session|a{64}|TEST CAR|CONTRACT TEST|2026-01-01|provenance|samples|profiles|coordinates|distanceM|speedMps|steamid/i,
  );
  assert.ok(html.length < 24000);
});
test("manual interval is included once and time gaps stay unavailable", async (t) => {
  const { state, analysis } = await setup(t, "losses-partial");
  state.nativeReview.selection = { startM: 470, endM: 510 };
  const html = reportBody(state, analysis);
  assert.match(
    html,
    /Выбранный участок<\/span>\s*<strong class="">Недостаточно данных/,
  );
  assert.match(html, /470,0–510,0 м/);
  assert.match(html, /Есть ограничения/);
  assert.match(html, /Недостаточно данных<\/td>/);
  assert.doesNotMatch(html, /NaN|undefined|Infinity/);
});
test("unavailable events, no losses and a changed A/B pair have distinct outcomes", async (t) => {
  const { state, analysis, source } = await setup(t);
  await source.comparePair("2", "1");
  assert.equal(reportBody(state, source.analysis), null);
  const swapped = {
    ...state,
    pair: source.analysis.summary.pair,
    analysisStatus: source.analysis.summary,
  };
  assert.match(reportBody(swapped, source.analysis), /B не проигрывает A/);
  assert.equal(reportBody(swapped, analysis), null);
  const empty = await setup(t, "losses-none");
  assert.match(
    reportBody(empty.state, empty.analysis),
    /Недостаточно данных для сравнения/,
  );
});
test("guard against pending or replaced sources and escape the display label", async (t) => {
  const { state, analysis } = await setup(t, "losses-no-coordinates");
  for (const overrides of [
    { loaded: false },
    { source: { mode: "demo" } },
    { pair: null },
    { pair: { ...state.pair, sessionId: "another-session" } },
    { analysisStatus: { phase: "pending" } },
    { analysisStatus: { phase: "failed" } },
  ])
    assert.equal(reportBody({ ...state, ...overrides }, analysis), null);
  const html = reportBody(state, analysis, '<img src=x onerror="alert(1)">');
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /Потеря №1/);
});
