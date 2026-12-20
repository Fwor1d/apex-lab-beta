// The synthetic exercise and the local file picker use the same UI checks.
// No private filenames, screenshots, trace files or telemetry in test output.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createServer } from "./serve.mjs";

const local = process.argv.includes("--local");
const mobile = !local && process.argv.includes("--mobile");
if (local && (process.env.CI || process.env.GITHUB_ACTIONS)) {
  throw Error("Локальная проверка записей недоступна в CI.");
}
const root = path.resolve(import.meta.dirname, "..");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(root, ".cache/playwright");
const engine = process.env.APEX_BROWSER === "webkit" ? "webkit" : "chromium";
const { [engine]: launcher, devices } = await import("playwright");
const server = createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;
const base = origin + "/apex-lab/";
let browser,
  page,
  phase = "запуск",
  blocked = false;
const at = (selector) => page.locator(selector);
const ready = () =>
  at(
    ".real-analysis:is([data-analysis-state=ready],[data-analysis-state=partial])",
  ).waitFor({ timeout: 90000 });

async function openFile(alias, file) {
  await page.goto(base + "#sessions");
  await at('main [data-action="import"]').first().click();
  if (!file)
    console.log(`В открывшемся браузере выберите локальную запись ${alias}.`);
  await at("#import-dialog").evaluate((dialog, alias) => {
    const hint = document.createElement("p");
    hint.textContent =
      "Проверка " + alias + " · Выберите файл .duckdb на этом устройстве.";
    dialog.prepend(hint);
  }, alias);
  if (file) await at("#recording-file").setInputFiles(file);
  await at(
    '#import-dialog [data-import-state]:is([data-import-state="failed"],[data-import-state="ready"],[data-import-state="partial"])',
  ).waitFor({ timeout: 300000 });
  assert.equal(
    await at('#import-dialog [data-import-state="failed"]').count(),
    0,
  );
  await at("#view-recording").click();
  await at(".real-pair").waitFor();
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

async function pair(a, b) {
  await ready();
  assert.equal(await at("#real-lap-a").inputValue(), a);
  assert.equal(await at("#real-lap-b").inputValue(), b);
  assert.equal(
    await page.evaluate(async () => {
      const s = (await import("./core/context.js")).appStore.state;
      return s.source.kind;
    }),
    local ? "telemetry-derived" : "synthetic",
  );
}

async function swap() {
  if (!(await at("#swap-real-pair").isVisible()))
    await at(".pair-toggle").click();
  await at("#swap-real-pair").click();
}

async function fitsScreen() {
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
}

async function verify(alias, a, b, variant) {
  const missing = variant === "losses-no-coordinates";
  phase = alias + " · импорт";
  if (local) await openFile(alias);
  else await openSynthetic(variant);
  phase = alias + " · пара и смена A/B";
  await page.goto(base + "#telemetry");
  await ready();
  if ((await at("#real-lap-a").inputValue()) === b) await swap();
  await pair(a, b);
  await swap();
  await pair(b, a);
  await swap();
  await pair(a, b);
  phase = alias + " · распознавание конфигурации";
  await at(".recording-reference summary").click();
  await at("#atlas-track").waitFor();
  if (local && !(await at("#atlas-layout").inputValue())) {
    console.log("Нужно уточнение. Выберите трассу и конфигурацию в браузере.");
    await at(".recording-reference").scrollIntoViewIfNeeded();
  }
  await at("[data-layout-id] #atlas-canvas").waitFor({
    timeout: local ? 120000 : 10000,
  });
  const label = (await at("[data-layout-name]").textContent()).replace(
    /^LMU · /,
    "",
  );
  assert.ok(label);
  if (!local)
    assert.equal(
      await at("#atlas-layout").inputValue(),
      "paul-ricard-1av2-short",
    );
  await at(".recording-reference summary").click();
  phase = alias + " · потеря и границы графика";
  const first = at(".overview-losses [data-loss-index]").first();
  await page.waitForFunction(
    () => {
      const coach = document.querySelector("[data-coach]");
      return coach && !coach.textContent.includes("Сверяем");
    },
    null,
    { timeout: 120000 },
  );
  const priorities = await at("[data-priority]").evaluateAll((items) =>
    items.map((item) =>
      [
        ...item.querySelectorAll(
          ".priority-head,.priority-fact,.priority-action,.priority-evidence",
        ),
      ].map((el) => el.textContent.trim()),
    ),
  );
  assert.ok(priorities.length <= 3);
  if (!local) {
    if (variant === "losses-mixed" || missing) {
      assert.equal(priorities.length, 3);
      await fitsScreen();
      assert.ok(
        await at("[data-priority]").evaluateAll((items) =>
          items.every(
            (item) =>
              item.clientHeight >= 44 && item.scrollWidth <= item.clientWidth,
          ),
        ),
      );
      if (missing) assert.match(priorities[0][3], /Недостаточно/);
      else assert.match(priorities[0][3], /3 из 3.*повторяется/);
      await at(".overview-coach").evaluate((el) =>
        el.scrollIntoView({ block: "center" }),
      );
      await page.locator(".overview-coach").screenshot({
        path: path.join(
          root,
          "evidence/rc/coach-" +
            engine +
            "-" +
            page.viewportSize().width +
            ".png",
        ),
      });
    } else assert.equal(priorities.length, 0);
  }
  let expected;
  const ranked = await first.isVisible();
  if (!local) assert.equal(ranked, variant === "losses-mixed" || missing);
  if (ranked) {
    const amount = await first.locator("strong").textContent();
    expected = amount.startsWith("<")
      ? "Разница менее 0,001 с"
      : amount.replace(/^\+/, "B теряет ");
    if (priorities.length) {
      assert.ok(priorities[0][0].includes(expected));
      const priority = at("[data-priority]").first();
      if (mobile) await priority.tap();
      else await priority.click();
      await at("#native-map-host").waitFor();
    } else await first.click();
  } else {
    console.log(
      "Нет подтверждённых потерь. Проверяем доступный интервал тепловой карты.",
    );
    await at('.tabs [data-mode="pitwall"]').click();
    await at(".time-heat summary").click();
    const slider = at(".heat-track input");
    await slider.waitFor();
    await slider.evaluate((el) => {
      const bands = [...document.querySelectorAll(".heat-bands i")];
      const available = bands
        .map((b, i) => (b.classList.contains("heat-gap") ? -1 : i))
        .filter((i) => i >= 0);
      if (!available.length) throw Error("No timed interval");
      el.value = String(available[Math.floor(available.length / 2)]);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expected = await at(".heat-value strong").textContent();
    await at(".heat-compare").click();
  }
  const timing = at(".section-result strong");
  await timing.waitFor();
  const value = await timing.textContent();
  assert.equal(value, expected);
  assert.equal(await at("#graph-section-time").textContent(), value);
  const windowState = () =>
    page.evaluate(async () => {
      const { state: s } = (await import("./core/context.js")).appStore;
      return [s.range[0], s.range[1], s.cursorM];
    });
  const selected = await windowState();
  assert.ok(
    selected.every(Number.isFinite) &&
      selected[1] > selected[0] &&
      selected[1] === selected[2],
  );
  const metrics = await at(".event-comparison > table tbody tr").evaluateAll(
    (rows) =>
      rows.map((row) =>
        [...row.querySelectorAll("td")].map((td) =>
          (td.querySelector("button") || td).firstChild.textContent.trim(),
        ),
      ),
  );
  assert.equal(metrics.length, 3);
  phase = alias + " · карта и общий курсор";
  if (!priorities.length) await at('[data-mode="map"]').click();
  if (missing) {
    await at('#native-map-host[data-spatial-state="unavailable"]').waitFor();
    assert.equal(
      await at("[data-native-path], #track-workspace, .pedal-marker").count(),
      0,
    );
    assert.deepEqual(await windowState(), selected);
  } else {
    await at(
      "#native-map-host:is([data-spatial-state=ready],[data-spatial-state=partial])",
    ).waitFor({ timeout: 90000 });
    assert.equal(await at("#native-paths [data-native-path]").count(), 2);
    assert.deepEqual(await windowState(), selected);
    assert.equal(await timing.textContent(), value);
    assert.equal(await at("#graph-section-time").textContent(), value);
    if (mobile) {
      await at("#native-plus").tap();
      for (const [width, height] of [
        [390, 844],
        [844, 390],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height });
        await fitsScreen();
        assert.deepEqual(await windowState(), selected);
        if (ranked)
          await page.screenshot({
            path: path.join(
              root,
              "evidence/rc",
              engine + "-map-" + width + ".png",
            ),
          });
      }
    } else await at("#native-plus").click();
  }
  if (mobile && ranked) {
    await at('.native-events [data-point="exitM"][data-role="b"]')
      .first()
      .tap();
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      missing ? "plot-speed" : "native-scene",
    );
    if (!missing) await at("#native-event-point.native-b").waitFor();
  }
  assert.deepEqual(await windowState(), selected);
  phase = alias + " · сохранённая карточка";
  await at(".section-report-link").click();
  const save = at("[data-save-report]");
  await save.waitFor();
  const file = page.waitForEvent("download");
  await save.click();
  const download = await file;
  try {
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const html = Buffer.concat(chunks).toString("utf8");
    // Parse in an inert document. Never execute a downloaded file.
    const result = await page.evaluate((html) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const card = doc.querySelector(".sr-card");
      return {
        priorities: [
          ...doc.querySelectorAll("[data-report-coach] .priority-item"),
        ].map((item) =>
          [
            ...item.querySelectorAll(
              ".priority-head,.priority-fact,.priority-action,.priority-evidence",
            ),
          ].map((el) => el.textContent.trim()),
        ),
        safe:
          !doc.querySelector("script,iframe,form,img,link,[src],[href]") &&
          !/\.duckdb|[a-f0-9]{64}|drivername|steamid|carsetup|samples|coordinates/i.test(
            html,
          ),
        header: doc.querySelector("header").textContent,
        title: card.querySelector(".sr-row span").textContent,
        value: card.querySelector("strong").textContent,
        metrics: [...card.querySelectorAll("tbody tr")]
          .slice(-3)
          .map((row) =>
            [...row.querySelectorAll("td")].map((td) => td.textContent.trim()),
          ),
      };
    }, html);
    assert.ok(result.safe && result.header.includes(label));
    assert.ok(
      result.header.includes("A · круг " + a) &&
        result.header.includes("B · круг " + b),
    );
    assert.ok(result.title.includes("Выбранный участок"));
    assert.equal(result.value, value);
    assert.deepEqual(result.metrics, metrics);
    assert.deepEqual(result.priorities, priorities);
  } finally {
    await download.delete();
  }
  phase = alias + " · очистка сессии";
  await page.goto(base + "#sessions");
  await at('main [data-action="release-recording"]').click();
  await page.goto(base + "#reports");
  assert.equal(await at(".lap-sheet,[data-save-report]").count(), 0);
  if (!local && ranked && !missing) {
    phase = "TEST · замена неполной записью";
    const { generateNativeFixture } =
      await import("../tests/fixtures/native-recording.mjs");
    const buffer = Buffer.from(
      await generateNativeFixture({
        directory: path.join(root, "tmp"),
        mutation: 'DROP TABLE "GPS Time"',
      }),
    );
    await openFile("TEST", {
      name: "partial.duckdb",
      mimeType: "application/octet-stream",
      buffer,
    });
    await at('main [data-import-state="partial"]').waitFor();
    await page.goto(base + "#telemetry");
    assert.equal(await at("[data-priority],.pedal-marker").count(), 0);
    assert.equal(await at("#real-lap-a").count(), 0);
    await page.goto(base + "#reports");
    await at(".real-unavailable").waitFor();
    assert.equal(await at(".lap-sheet,[data-save-report]").count(), 0);
  }
  assert.equal(blocked, false);
  console.log(
    `PASS ${variant ?? alias} · A/B, контур, участок, карта, графики, HTML и закрытие`,
  );
}

try {
  const tmp = path.join(root, "tmp");
  await fs.mkdir(tmp, { recursive: true });
  browser = await launcher.launch({
    headless: !local,
    env: { ...process.env, TMPDIR: tmp },
  });
  for (const [alias, a, b, variant] of local
    ? [
        ["S2", "2", "4"],
        ["S4", "1", "2"],
      ]
    : [
        ["TEST", "1", "2", "losses-mixed"],
        ["TEST", "1", "2", "losses-none"],
        ["TEST", "1", "2", "losses-no-coordinates"],
      ]) {
    const context = await browser.newContext({
      ...(mobile
        ? devices["iPhone 13"]
        : { viewport: { width: 1366, height: 900 } }),
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      const r = route.request();
      if (
        (r.url().startsWith(base) ||
          r.url().startsWith("blob:" + origin + "/")) &&
        r.method() === "GET" &&
        !r.postData() &&
        !new URL(r.url()).search
      )
        return route.continue();
      blocked = true;
      return route.abort();
    });
    page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", () => {
      blocked = true;
    });
    try {
      await verify(alias, a, b, variant);
    } finally {
      await context.close();
    }
  }
} catch (error) {
  console.error("Не пройдена проверка · " + phase);
  if (!local) console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.close();
}
