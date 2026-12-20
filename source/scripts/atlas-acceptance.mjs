import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createServer } from "./serve.mjs";
const root = path.resolve(import.meta.dirname, "..");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(root, ".cache/playwright");
const { chromium, webkit } = await import("playwright");
const engine = process.env.APEX_BROWSER === "webkit" ? "webkit" : "chromium";
const out = path.join(root, "evidence", "atlas", engine);
await fs.mkdir(out, { recursive: true });
const { tracks } = JSON.parse(
  await fs.readFile(path.join(root, "dist/atlas/catalog.json")),
);
const server = createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;
const base = origin + "/apex-lab/";
let browser;
try {
  browser = await { chromium, webkit }[engine].launch();
  const page = await browser.newPage({
    viewport: { width: 1366, height: 900 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + " " + r.url());
  });
  await page.route("**/*", (route) => {
    const r = route.request();
    if (r.url().startsWith(base) && r.method() === "GET" && !r.postData())
      return route.continue();
    errors.push(r.url());
    return route.abort();
  });
  await page.goto(base + "#atlas");
  const host = page.locator("[data-reference]");
  const track = page.locator("#atlas-track"),
    layout = page.locator("#atlas-layout");
  const ready = (id) =>
    page.locator(`[data-layout-id="${id}"] #atlas-canvas`).waitFor();
  const shot = (name) =>
    page.screenshot({
      path: path.join(out, name + ".png"),
      fullPage: true,
      animations: "disabled",
    });
  await ready("sebring-wec");
  const shapes = new Map();
  let opened = 0;
  for (const [width, height] of [
    [1366, 900],
    [320, 670],
  ]) {
    await page.setViewportSize({ width, height });
    for (const t of tracks) {
      await track.selectOption(t.id);
      assert.equal(
        await layout.locator("option").count(),
        t.layouts.length + 1,
      );
      for (const l of t.layouts) {
        await layout.selectOption(l.id);
        await ready(l.id);
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(() => r())),
            ),
        );
        const result = await host.evaluate((h) => {
          const svg = h.querySelector("svg"),
            p = svg.querySelector(".reference-line");
          const box = p.getBBox(),
            v = svg.viewBox.baseVal;
          return {
            fits:
              box.width > 0 &&
              box.height > 0 &&
              box.x >= v.x &&
              box.y >= v.y &&
              box.x + box.width <= v.x + v.width &&
              box.y + box.height <= v.y + v.height,
            d: p.getAttribute("d"),
            href: h.querySelector("[data-download]").href,
            overflow: document.documentElement.scrollWidth > innerWidth,
            label: h.querySelector("[data-layout-name]").textContent,
            targets: [
              ...h.querySelectorAll("button:not([hidden]),select"),
            ].every((e) => e.getBoundingClientRect().height >= 44),
          };
        });
        assert.ok(
          result.fits && !result.overflow && result.targets,
          l.id + " " + JSON.stringify({ ...result, d: undefined }),
        );
        assert.equal(result.href, base + l.file);
        assert.equal(result.label, "LMU · " + l.lmu);
        assert.equal(result.d.split("L").length, l.vertices);
        if (shapes.has(l.file)) assert.equal(shapes.get(l.file), result.d);
        shapes.set(l.file, result.d);
        if (
          [
            "paul-ricard-elms",
            "paul-ricard-1av2",
            "watkins-glen-short",
            "watkins-glen-gp",
            "algarve-gp",
            "bahrain-paddock",
            "cota-national",
          ].includes(l.id)
        ) {
          await page.evaluate(() => scrollTo(0, 0));
          await shot(l.id + "-" + width);
        }
        opened++;
      }
    }
    console.log(
      "PASS",
      engine,
      width,
      tracks.length,
      "tracks",
      opened,
      "opens",
    );
  }
  assert.equal(shapes.size, 36);
  assert.equal(new Set(shapes.values()).size, shapes.size);
  await page.locator('[data-zoom="in"]').tap();
  assert.notEqual(await host.locator("output").innerText(), "1×");
  await page.locator('[data-zoom="fit"]').tap();
  assert.equal(await host.locator("output").innerText(), "1×");
  // Delayed and corrupted files must not replace the new selection or show a fallback.
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  const delayed = "**/bahrain-endurance.geojson";
  await page.route(delayed, async (route) => {
    await blocked;
    await route.continue();
  });
  await track.selectOption("bahrain");
  const requested = page.waitForRequest(delayed);
  await layout.selectOption("bahrain-endurance");
  await requested;
  await layout.selectOption("bahrain-outer");
  await ready("bahrain-outer");
  const received = page.waitForResponse(delayed);
  release();
  await (await received).finished();
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  assert.equal(await host.getAttribute("data-layout-id"), "bahrain-outer");
  await page.route("**/bahrain-paddock.geojson", (r) =>
    r.fulfill({ body: "{}" }),
  );
  await track.selectOption("bahrain");
  await layout.selectOption("bahrain-paddock");
  await host.getByText(/не прошёл проверку/).waitFor();
  assert.equal(await host.locator("svg").isVisible(), false);
  await layout.selectOption("bahrain-outer");
  await ready("bahrain-outer");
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
  async function recording(layout) {
    await page.evaluate(async (layout) => {
      const { appStore: s } = await import("./core/context.js");
      const { trajectoryFixture, duckFile } =
        await import("./__test/trajectory-source.mjs");
      const { source, client } = trajectoryFixture({ variant: "losses-mixed" });
      const call = client.call.bind(client);
      client.call = async (action, ...args) => {
        const result = await call(action, ...args);
        if (action === "open") {
          result.metadata.TrackName = "Paul Ricard";
          result.metadata.TrackLayout = layout;
        }
        return result;
      };
      s.setSource(source);
      s.setImportStatus({ phase: "validating" });
      s.setImportStatus({ phase: "importing" });
      await source.open(duckFile());
      s.commitImportedSource();
      s.setImportStatus({ phase: "ready" });
      s.state.mode = "map";
      location.hash = "telemetry";
    }, layout);
    await page
      .locator('[data-spatial-state="ready"],[data-spatial-state="partial"]')
      .waitFor();
    await page.locator(".recording-reference summary").click();
  }
  await recording("1A-V2 Short");
  await ready("paul-ricard-1av2-short");
  assert.equal(
    await host.locator("[data-native-marker], [data-heat-index]").count(),
    0,
  );
  await page.locator(".native-losses summary").click();
  await page.locator("[data-loss-index]").first().click();
  await page.locator(".time-heat summary").click();
  await page
    .locator("#native-heat path")
    .first()
    .waitFor({ state: "attached" });
  const measure = () =>
    page.evaluate(async () => {
      const s = (await import("./core/context.js")).appStore.snapshot();
      return [
        s.range,
        s.cursorM,
        s.nativeCamera,
        document.querySelector(".section-result strong").textContent,
        document.querySelector("#graph-section-time").textContent,
      ];
    });
  const before = await measure();
  assert.equal(before[3], before[4]);
  await layout.selectOption("paul-ricard-3a");
  await ready("paul-ricard-3a");
  assert.deepEqual(await measure(), before);
  await page.goto(base + "#atlas");
  await ready("paul-ricard-3a");
  await page.goto(base + "#telemetry");
  await ready("paul-ricard-3a");
  await page.locator("[data-automatic]").click();
  await ready("paul-ricard-1av2-short");
  await recording("unknown");
  assert.equal(await layout.inputValue(), "");
  assert.equal(await host.locator("svg").isVisible(), false);
  await layout.selectOption("paul-ricard-1a");
  await ready("paul-ricard-1a");
  if (!(await page.locator("#swap-real-pair").isVisible()))
    await page.locator(".pair-toggle").click();
  await page.locator("#swap-real-pair").click();
  await page
    .locator('[data-spatial-state="ready"],[data-spatial-state="partial"]')
    .waitFor();
  await ready("paul-ricard-1a");
  await page.locator("#atlas-track").focus({ preventScroll: true });
  await page.locator(".recording-reference").evaluate((el) => {
    window.scrollBy(0, el.getBoundingClientRect().top - 70);
  });
  await page.screenshot({
    path: path.join(out, "recording-reference.png"),
    animations: "disabled",
  });
  // Follow the same selection from a swapped pair through a saved offline file.
  await page.locator(".recording-reference summary").click();
  const losses = page.locator(".native-losses");
  if (!(await losses.evaluate((e) => e.open)))
    await losses.locator("summary").click();
  await losses.locator("[data-loss-index]").first().click();
  const selected = await measure();
  await page.locator(".section-report-link").click();
  const save = page.locator("[data-save-report]");
  await save.waitFor();
  const preview = page.locator(".lap-sheet");
  assert.match(await preview.innerText(), /Paul Ricard - 1A · выбрано вручную/);
  assert.match(await preview.innerText(), /A · круг 2/);
  assert.match(await preview.innerText(), /B · круг 1/);
  assert.equal(
    await preview.locator(".sr-card").first().locator("strong").textContent(),
    selected[3],
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  const downloaded = page.waitForEvent("download");
  await save.click();
  const file = await downloaded;
  assert.equal(file.suggestedFilename(), "apex-lab-ab.html");
  const dest = path.join(out, "comparison.html");
  await file.saveAs(dest);
  await page.goto(base + "#telemetry");
  await page.locator(".section-result strong").waitFor();
  assert.deepEqual(await measure(), selected);
  const standalone = await browser.newPage({
    offline: true,
    viewport: { width: 320, height: 710 },
  });
  const fileURL = pathToFileURL(dest).href;
  standalone.on("request", (r) => {
    if (r.url() !== fileURL) errors.push(r.url());
  });
  standalone.on("pageerror", (e) => errors.push(e.message));
  await standalone.goto(fileURL);
  assert.equal(
    await standalone
      .locator("script,img,iframe,form,link,[src],[href]")
      .count(),
    0,
  );
  assert.match(
    await standalone.locator("article").innerText(),
    /Выбранный участок/,
  );
  assert.equal(
    await standalone
      .locator(".sr-card")
      .first()
      .locator("strong")
      .textContent(),
    selected[3],
  );
  for (const width of [320, 1366]) {
    await standalone.setViewportSize({ width, height: 900 });
    assert.ok(
      await standalone.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await standalone.screenshot({
      path: path.join(out, "report-" + width + ".png"),
    });
  }
  await standalone.close();
  console.log(
    "PASS selected A/B result, local HTML download and standalone offline opening at 320 and 1366 px",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS selection, zoom, missing map, A/B, manual correction, reset, isolation and local requests",
  );
} finally {
  await browser?.close();
  server.close();
}
