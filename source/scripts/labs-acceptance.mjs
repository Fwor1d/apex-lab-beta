// Only synthetic inputs. The file-picker path and the eligible-pair transport
// are deliberately separate, since the importer rejects synthetic certification.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createServer } from "./serve.mjs";
import { generateNativeFixture } from "../tests/fixtures/native-recording.mjs";
const root = path.resolve(import.meta.dirname, "..");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(root, ".cache/playwright");
const engine = process.env.APEX_BROWSER === "webkit" ? "webkit" : "chromium";
const { [engine]: launcher } = await import("playwright");
const browser = await launcher.launch();
const server = createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;
const base = origin + "/apex-lab-beta/";
const shots = path.join(root, "evidence/labs");
const video = process.env.LAB_VIDEO === "1";
const errors = [];
let page;
const at = (x) => page.locator(x);
const delay = (ms) => page.waitForTimeout(ms);
async function show(name, ms = 900) {
  await delay(page.video() ? ms : 80);
  await page.screenshot({
    path: path.join(
      shots,
      engine + "-" + page.viewportSize().width + "-" + name + ".png",
    ),
  });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    name,
  );
}
async function fresh(width = 1280, record = false) {
  if (page) await page.close();
  const viewport = { width, height: 800 };
  page = await browser.newPage({
    viewport,
    reducedMotion: record && video ? "no-preference" : "reduce",
    ...(record && video ? { recordVideo: { dir: shots, size: viewport } } : {}),
  });
  page.setDefaultTimeout(7500);
  page.on("pageerror", (err) => {
    errors.push(err.message);
    console.error(err.message);
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin === origin ||
      url.protocol === "blob:" ||
      url.protocol === "data:"
    )
      return route.continue();
    errors.push(url.origin);
    return route.abort();
  });
}
async function openSynthetic(variant) {
  for (const name of [
    "trajectory-source.mjs",
    "analysis-source.mjs",
    "session-summary.mjs",
  ]) {
    const code = (
      await fs.readFile(path.join(root, "tests/fixtures", name), "utf8")
    )
      .replaceAll("../../app/", "../")
      .replaceAll("../../engine/", "../engine/");
    await page.route(base + "__test/" + name, (r) =>
      r.fulfill({ body: code, contentType: "text/javascript" }),
    );
  }
  await page.goto(base + "#sessions");
  await page.evaluate(async (variant) => {
    const { appStore: store } = await import("./core/context.js");
    const { trajectoryFixture, duckFile } =
      await import("./__test/trajectory-source.mjs");
    const { source, summary, profiles } = trajectoryFixture({ variant });
    if (variant === "losses-mixed") {
      const extra = structuredClone(profiles[2]);
      extra.provenance.lapId = "4";
      profiles.push(extra);
      const lap = structuredClone(summary.laps[2]);
      lap.lapId = "4";
      summary.laps.push(lap);
    }
    // This synthetic transport normally supplies only a pair. Race Lab also
    // needs explicit completion, clock agreement and a continuous lap number.
    summary.laps.forEach((lap, i) =>
      Object.assign(lap.validation, {
        lapNumber: i + 1,
        completed: true,
        timingAgreement: true,
        lapSequenceContinuous: true,
        startDerivedFromLapTime: true,
        pitStateKnown: true,
        metadataComplete: true,
      }),
    );
    summary.metadata.TrackName = "Circuit Paul Ricard";
    summary.metadata.TrackLayout = "1A-V2 Short";
    store.setSource(source);
    store.setImportStatus({ phase: "validating" });
    store.setImportStatus({ phase: "importing" });
    await source.open(duckFile());
    store.commitImportedSource();
    store.setImportStatus({ phase: "ready" });
  }, variant);
}
async function raceImport() {
  await fresh(390);
  await page.goto(base + "#sessions");
  await at('main [data-action="import"]').first().click();
  await fs.mkdir(path.join(root, "tmp"), { recursive: true });
  const db = await generateNativeFixture({ directory: path.join(root, "tmp") });
  await at("#recording-file").setInputFiles({
    name: "synthetic.duckdb",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(db),
  });
  await at("#view-recording").click({ timeout: 90000 });
  await at('.imported-session [href="#race"]').click();
  const lap = at("[data-race-include]:enabled").first();
  await lap.uncheck();
  assert.equal(await lap.isChecked(), false);
  const input = (k) => at('[data-race-input="' + k + '"]');
  assert.equal(await input("fuelL").inputValue(), "");
  assert.equal(await input("burnL").inputValue(), "");
  for (const [k, v] of Object.entries({
    laps: 6,
    fuelL: "5,5",
    tankL: 16,
    burnL: "2,7",
    highBurnL: "2,8",
    reserveL: 1,
    pitLossS: 22,
    paceS: 80,
  }))
    await input(k).fill(String(v));
  await at('[data-race-delay="2"]').click();
  assert.match(
    await at("[data-race-results]").innerText(),
    /Не доехать до пита/,
  );
  await show("manual");
  console.log("PASS DuckDB import, missing fuel, manual values and high burn");
}
async function controller() {
  await fresh(390);
  await page.addInitScript(() => {
    window.testAxis = -1;
    Object.defineProperty(navigator, "getGamepads", {
      value: () =>
        window.testAxis === null
          ? []
          : [
              {
                id: "TEST",
                index: 0,
                connected: true,
                mapping: "",
                axes: [window.testAxis],
                buttons: [],
              },
            ],
    });
  });
  await page.goto(base + "#dashboard");
  await at("#menu").click();
  await at('#nav a[href="#pedals"]').click();
  await at("#pedal-live").waitFor();
  await delay(350);
  const move = (v) =>
    page.evaluate((value) => {
      window.testAxis = value;
    }, v);
  await move(0);
  await at('[data-pedal-phase="arming"]').waitFor();
  assert.equal(await at("#pedal-live").innerText(), "50 %");
  await move(-1);
  await at('[data-pedal-phase="countdown"]').waitFor();
  await move(null);
  await at('[data-pedal-phase="aborted"]').waitFor();
  assert.equal(
    await at("#pedal-result").getAttribute("data-complete"),
    "false",
  );
  await move(-1);
  await at("#pedal-start").waitFor();
  await at("#pedal-demo").click();
  await at('[data-pedal-phase="done"]').waitFor({ timeout: 40000 });
  assert.match(await at("#pedal-repeat").innerText(), /п\. п\.|п\.п\./);
  console.log(
    "PASS synthetic partial press, disconnect, reconnect, five DEMO presses",
  );
}
async function demo() {
  await page.goto(base + "#race");
  await at(".rl-table").waitFor();
  await show("race");
  await at('[data-race-pit="4"]').press("Enter");
  assert.equal(await at(".rl-linked").count(), 2);
  await show("pit");
  await at("[data-race-move]").selectOption("7");
  assert.equal(await at('[data-race-pit="7"]').count(), 1);
  if (page.video()) await delay(750);
  await at("[data-race-restore]").click();
  await at('[data-race-include="9"]').uncheck();
  if (page.video()) await delay(750);
  await at('[data-race-stint="a"]').selectOption("2");
  assert.equal(await at('[data-race-stint="b"]').inputValue(), "1");
  await at("[data-race-strategy]").click();
  await at('[data-race-input="fuelL"]').fill("2");
  await at('[data-race-input="mode"]').selectOption("time");
  await at('[data-race-delay="1"]').click();
  await at(".rl-details summary").click();
  assert.match(
    await at("[data-race-results]").innerText(),
    /Не доехать до пита/,
  );
  await at(".rl-planner").evaluate((e) => e.scrollIntoView({ block: "start" }));
  await show("strategy", 1400);
  await at('[data-race-lap="2"]').click();
  await at(".race-return").click();
  assert.equal(await at('[data-race-input="fuelL"]').inputValue(), "2");
  assert.equal(await at('[data-race-include="9"]').isChecked(), false);
  assert.equal(await at('[data-race-stint="a"]').inputValue(), "2");
  console.log("PASS DEMO pit, two stints, exclusion, strategy and return");
}
const clock = () =>
  page.evaluate(
    async () => (await import("./core/context.js")).appStore.state.replay,
  );
async function replay(missing = false) {
  await openSynthetic(missing ? "losses-no-coordinates" : "losses-mixed");
  await page.goto(base + "#race");
  await at(".rl-table").waitFor();
  const include = at("[data-race-include]:enabled").first();
  await include.uncheck();
  assert.equal(await include.isChecked(), false);
  await include.check();
  await page.goto(base + "#telemetry");
  const priority = at("[data-priority]").first();
  await priority.waitFor();
  await priority.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await show(missing ? "nocoord" : "loss");
  await priority.click();
  await at(
    "#native-map-host:is([data-spatial-state=ready],[data-spatial-state=partial],[data-spatial-state=unavailable])",
  ).waitFor();
  const repeat = at(".event-comparison [data-replay-section]");
  await repeat.waitFor();
  await at("#rate").selectOption("0.5");
  await repeat.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await show(missing ? "fallback-card" : "card");
  await repeat.click();
  await at(".replay-panel").waitFor();
  await page.waitForFunction(
    async () =>
      (await import("./core/context.js")).appStore.state.replay?.elapsedS >
      0.08,
  );
  if (video && page.video()) await delay(1050);
  await at("#play").press("Space");
  const paused = await clock();
  await delay(160);
  assert.deepEqual(await clock(), paused);
  assert.ok(paused.elapsedS > 0 && paused.elapsedS < paused.durationS);
  await at("#cursor").evaluate((e) => {
    e.value = String(Number(e.max) * 0.5);
    e.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await at("#rate").selectOption("2");
  await at("#rate").selectOption("1");
  const half = await clock();
  assert.ok(Math.abs(half.elapsedS - half.durationS / 2) < 1e-5);
  assert.notEqual(half.aM, half.bM);
  for (const [selector, key] of [
    ["[data-replay-cursor]", "aM"],
    ["[data-cursor]", "bM"],
  ]) {
    const line = at("#plot-speed " + selector);
    assert.equal(Number(await line.getAttribute("data-distance")), half[key]);
  }
  if (missing) {
    assert.match(await at("#replay-hint").innerText(), /графиках/);
    assert.equal(await at(".replay-car").count(), 0);
    await show("graphs-only");
    for (const id of ["#play", "#replay-hint", "#plot-speed"]) {
      const rect = await at(id).boundingBox();
      assert.ok(
        rect.y > 50 && rect.y + rect.height <= 800,
        id + " outside mobile screen",
      );
    }
    await at("[data-replay-stop]").click();
    assert.equal(await clock(), null);
    await at(".event-comparison [data-train-section]").click();
    await at('[data-pedal-exercise="record"][aria-pressed="true"]').waitFor();
    console.log("PASS graphs-only replay without coordinates");
    return;
  }
  assert.equal(await at("#native-markers .replay-car:visible").count(), 2);
  await show("replay", 1100);
  await at(".replay-panel [data-train-section]").click();
  await at("#pedal-source").waitFor();
  await page.waitForFunction(() =>
    /не видит|не предоставил/.test(
      document.querySelector("#pedal-hint")?.textContent,
    ),
  );
  assert.match(await at("#pedal-source").innerText(), /TEST · A · круг 1/);
  await show("pedal");
  await at("#pedal-demo").click();
  await at('[data-pedal-phase="running"]').waitFor();
  await show("attempt", 650);
  await at("#pedal-result[data-complete=true]").waitFor({ timeout: 15000 });
  for (const key of ["release", "peak"])
    assert.notEqual(await at("#pedal-" + key).innerText(), "—");
  await at("#pedal-result").evaluate((e) =>
    e.scrollIntoView({ block: "center" }),
  );
  await show("score", 1800);
  await at("#pedal-back").click();
  await at(".replay-panel").waitFor();
  assert.deepEqual(await clock(), half);
  await page.goto(base + "#race");
  await at(".rl-table").waitFor();
  await page.goto(base + "#telemetry");
  await at(".replay-panel").waitFor();
  assert.deepEqual(await clock(), half);
  console.log(
    "PASS dual clocks, pause, scrub, cars, pedal target and score, resume",
  );
}
try {
  await raceImport();
  await fresh(1280, true);
  await demo();
  await replay();
  if (video) {
    const v = page.video();
    await page.close();
    await v.saveAs(path.join(shots, "labs.webm"));
    await v.delete();
    page = null;
  }
  await fresh(320);
  await replay(true);
  await fresh(390);
  await replay();
  await controller();
  assert.deepEqual(errors, []);
  console.log(engine, "PASS no external requests, no page errors");
} catch (e) {
  if (page && !page.isClosed())
    await page.screenshot({ path: path.join(shots, engine + "-failure.png") });
  throw e;
} finally {
  await browser.close();
  server.close();
}
