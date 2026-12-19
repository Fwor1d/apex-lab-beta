import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { createServer } from "./serve.mjs";
const root = path.resolve(import.meta.dirname, ".."),
  engine = process.env.APEX_BROWSER === "webkit" ? "webkit" : "chromium",
  out = path.join(root, "evidence/phase4", engine);
await fs.mkdir(out, { recursive: true });
await fs.mkdir(path.join(root, "tmp"), { recursive: true });
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(root, ".cache/playwright");
const playwright = await import("playwright"),
  server = createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`,
  base = "/apex-lab/";
const context = await playwright[engine].launchPersistentContext(
  path.join(root, "tmp", "phase4-browser-" + engine),
  {
    headless: true,
    viewport: { width: 1440, height: 900 },
    hasTouch: true,
    reducedMotion: "reduce",
    acceptDownloads: false,
    env: { ...process.env, TMPDIR: path.join(root, "tmp") },
  },
);
const report = {
  engine,
  platform: process.platform,
  node: process.version,
  checks: [],
  errors: [],
  prohibitedRequests: [],
  screenshots: [],
  performance: [],
  authenticAcceptance: "pending: synthetic transport only",
  touch:
    engine === "chromium"
      ? "pending"
      : "WebKit tap only; physical pinch not verified",
};
context.on("request", (r) => {
  const u = r.url();
  if (
    (!u.startsWith(origin + "/") && !u.startsWith("blob:" + origin + "/")) ||
    r.method() !== "GET" ||
    r.postData() ||
    new URL(u).search
  )
    report.prohibitedRequests.push("non-local/non-GET/payload");
});
await context.route("**/*", (r) =>
  r
    .request()
    .url()
    .startsWith(origin + "/") ||
  r
    .request()
    .url()
    .startsWith("blob:" + origin + "/")
    ? r.continue()
    : r.abort(),
);
for (const name of [
  "trajectory-source.mjs",
  "analysis-source.mjs",
  "session-summary.mjs",
]) {
  const contents = (
    await fs.readFile(path.join(root, "tests/fixtures", name), "utf8")
  )
    .replaceAll("../../app/", "../")
    .replaceAll("../../engine/", "../engine/");
  await context.route(origin + base + "__test/" + name, (r) =>
    r.fulfill({ contentType: "text/javascript", body: contents }),
  );
}
await context.addInitScript(() => {
  localStorage.setItem("apex-motion", "off");
  sessionStorage.setItem("apex-startup-r4", "1");
});
const page = context.pages()[0] ?? (await context.newPage());
page.setDefaultTimeout(20000);
page.on("pageerror", (e) =>
  report.errors.push({ message: e.message, check: report.runningCheck }),
);
const state = () =>
  page.evaluate(async () =>
    (await import("./core/context.js")).appStore.snapshot(),
  );
const command = (action, values = []) =>
  page.evaluate(
    async ({ action, values }) => {
      const store = (await import("./core/context.js")).appStore;
      return store[action](...values);
    },
    { action, values },
  );
const check = async (name, fn) => {
  report.runningCheck = name;
  await fn();
  report.checks.push(name);
  console.log("PASS " + name);
};
const mode = async (value) => {
  await page.locator(`[data-mode=${value}]`).first().click();
};
async function settled() {
  const terminal = ["ready", "partial", "failed", "unavailable", "cancelled"];
  const selector = terminal
    .map((phase) => `[data-spatial-state="${phase}"]`)
    .join(",");
  await page.locator(`#native-map-host:is(${selector})`).waitFor();
  const current = await state();
  assert.ok(terminal.includes(current.spatialStatus.phase));
  assert.notEqual(current.analysisStatus.phase, "pending");
}
async function fixture(variant = "normal", nativePoints = 201, view = "map") {
  await page.evaluate(
    async ({ variant, nativePoints, view }) => {
      const { appStore } = await import("./core/context.js"),
        { trajectoryFixture, duckFile } =
          await import("./__test/trajectory-source.mjs");
      window.__releaseNative = null;
      const f = trajectoryFixture({
        variant,
        nativePoints,
        profileMutation(profile, j) {
          if (variant !== "section" && variant !== "section-gap") return;
          for (const sample of profile.samples) {
            const d = sample.distanceM, minimum = 133 + j * 6;
            sample.speedMps = 30 - j + Math.max(0, minimum - d) * 0.09
              + Math.min(75, Math.max(0, d - minimum)) * (j ? 0.075 : 0.09);
            if (variant === "section-gap" && !j && d >= 190 && d <= 210)
              sample.speedMps = null;
          }
        },
        beforeCall: async (action) => {
          if (action === "native-trajectory" && variant === "failed")
            throw Error("PRIVATE SENTINEL");
          if (action === "native-trajectory" && variant === "delayed")
            await new Promise((r) => (window.__releaseNative = r));
        },
      });
      appStore.setSource(f.source);
      appStore.setImportStatus({ phase: "validating" });
      appStore.setImportStatus({ phase: "importing" });
      await f.source.open(duckFile());
      appStore.commitImportedSource();
      appStore.setImportStatus({
        phase: "ready",
        message: "TEST · synthetic native fixture",
      });
      window.__fixture = f;
      location.hash = "telemetry";
      appStore.state.mode = view;
    },
    { variant, nativePoints, view },
  );
  if (view === "overview") {
    await page.locator(".overview-losses").waitFor();
    return;
  }
  if (view === "pitwall") {
    await page.locator(".pitwall-review").waitFor();
    return;
  }
  await page.waitForSelector("#native-map-host");
  if (variant === "delayed")
    await page.waitForFunction(() => !!window.__releaseNative);
  else await settled();
}
async function shot(name) {
  await page.screenshot({
    path: path.join(out, name + ".png"),
    fullPage: true,
    animations: "disabled",
  });
  report.screenshots.push(name + ".png");
}
async function checkSectionSelector(panel) {
  // WebKit can defer painting the native select in a newly opened details.
  // Check real keyboard focus in addition to the post-paint visibility.
  const selector = panel.locator(".event-zone");
  await selector.focus();
  await selector.waitFor({ state: "visible" });
  assert.ok(await selector.evaluate(el => document.activeElement === el));
}
async function assertCursor() {
  const result = await page.evaluate(async () => {
    const { appStore } = await import("./core/context.js"),
      s = appStore.state;
    return {
      d: s.cursorM,
      time: s.playback.timeS,
      mapped: appStore.source.timeAt(s.b, s.cursorM),
      markers: ["a", "b"].map((r) => {
        const p = appStore.source.positionAt(s[r], s.cursorM),
          el = document.querySelector(`[data-native-marker=${r}]`);
        return {
          p,
          hidden: !el || getComputedStyle(el).display === "none",
          transform: el?.getAttribute("transform"),
          time: el?.dataset.time,
        };
      }),
      hud: document.querySelector("#hud-speed")?.textContent,
      speed: appStore.source.valueAt(s.b, s.cursorM)?.speedMps,
      curves: [...document.querySelectorAll(".real-plot [data-cursor]")].map(
        (e) => Number(e.dataset.distance),
      ),
    };
  });
  assert.ok(Math.abs(result.time - result.mapped) < 1e-9);
  assert.equal(result.curves.length, 5);
  if (Number.isFinite(result.speed))
    assert.ok(
      result.hud.includes(
        (result.speed * 3.6).toLocaleString("ru-RU", {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        }),
      ),
    );
  assert.ok(result.curves.every((d) => d === result.d));
  for (const { p, hidden, transform, time } of result.markers) {
    assert.equal(hidden, !p);
    if (p) {
      assert.equal(transform, `translate(${p.x},${-p.y})`);
      assert.equal(Number(time), p.timeS);
    }
  }
}
try {
  await page.goto(origin + base + "#telemetry");
  await check(
    "Native engine synthetic A/B paths, common raw frame, labels and no DEMO overlays",
    async () => {
      await fixture();
      assert.equal((await state()).spatialStatus.phase, "ready");
      assert.equal(await page.locator("[data-native-path]").count(), 2);
      assert.equal(
        await page.locator("#map,#track-workspace,[data-map-event]").count(),
        0,
      );
      assert.match(await page.locator("#native-map-host").innerText(), /TEST/);
      assert.equal((await state()).source.kind, "synthetic");
      await command("seekDistance", [1000]);
      await assertCursor();
    },
  );
  await check(
    "Six viewports: uniform fit containment, no overflow, readable labels, native 44px controls",
    async () => {
      for (const [width, height] of [
        [1440, 900],
        [1280, 720],
        [768, 1024],
        [320, 640],
        [390, 844],
        [844, 390],
      ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => scrollTo(0, 0));
        await page.waitForTimeout(100);
        const scene = await page.locator("#native-scene").boundingBox();
        assert.ok(scene.y >= 0 && scene.y + scene.height <= height,
          JSON.stringify({ width, height, scene }));
        assert.equal(await page.locator("#native-follow").inputValue(), "fit");
        assert.equal(await page.locator("#native-markers circle").count(), 2);
        assert.equal(await page.locator(".directional-car").count(), 0);
        await page.locator("#native-fit").click();
        await page.waitForTimeout(60);
        const metrics = await page.evaluate(() => {
          const svg = document.querySelector("#native-scene"),
            v = svg.viewBox.baseVal,
            r = svg.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            small: [
              ...document.querySelectorAll(
                "#native-map-host p,#native-map-host button,#native-map-host select,#native-map-host span",
              ),
            ]
              .filter(
                (e) =>
                  e.getClientRects().length &&
                  parseFloat(getComputedStyle(e).fontSize) < 11,
              )
              .map((e) => e.tagName),
            short: [
              ...document.querySelectorAll(
                ".native-toolbar button,.native-toolbar select",
              ),
            ]
              .filter((e) => e.getBoundingClientRect().height < 44)
              .map((e) => e.id),
            ratio: Math.abs(v.width / v.height - r.width / r.height),
            paths: [...document.querySelectorAll("[data-native-path]")].map(
              (p) => {
                const b = p.getBBox();
                return {
                  x: b.x - v.x,
                  y: b.y - v.y,
                  right: v.x + v.width - b.x - b.width,
                  bottom: v.y + v.height - b.y - b.height,
                };
              },
            ),
          };
        });
        assert.ok(metrics.overflow <= 0, JSON.stringify(metrics));
        assert.deepEqual(metrics.small, []);
        assert.deepEqual(metrics.short, []);
        assert.ok(metrics.ratio < 0.0001);
        assert.ok(
          metrics.paths.every((p) => Object.values(p).every((v) => v > 0)),
        );
        await page.evaluate(() => scrollTo(0, 0));
        await shot("native-" + width);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    },
  );
  await check("Measured events use sampled coordinates, pause playback and preserve the analysis range", async () => {
    const panel = page.locator(".native-events");
    await panel.locator(":scope > summary").click();
    await checkSectionSelector(panel);
    assert.match(await panel.innerText(), /синтетические данные/);
    assert.equal(await panel.locator('[data-point="fullThrottleM"]').count(), 0);
    assert.match(await panel.locator("tbody tr").nth(1).innerText(),/Недостаточно данных/);
    await panel.locator(".section-pedals summary").click();
    for (const [width, height] of [[1440,900],[390,844],[320,640],[844,390]]) {
      await page.setViewportSize({width,height});
      const ok = await panel.evaluate(el =>
        el.scrollWidth <= el.clientWidth + 1 &&
        [...el.querySelectorAll("button")].every(button => {
          const r = button.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 && button.scrollWidth <= button.clientWidth + 1;
        }));
      assert.ok(ok, "Event controls at " + width);
    }
    await page.setViewportSize({width:1440,height:900});
    const range = (await state()).range;
    await page.locator("#play").click();
    await panel.locator('[data-point="startM"][data-role="a"]').click();
    assert.equal((await state()).playback.playing, false);
    assert.equal((await state()).cursorM,100);
    await assertCursor();
    const circle = page.locator("#native-event-point");
    assert.ok(await circle.isVisible());
    await shot("measured-event");
    for (const role of ["a","b"]) {
      await panel.locator(`[data-point="endM"][data-role="${role}"]`).click();
      await assertCursor();
      const p=await page.evaluate(async role=>{
        const {appStore}=await import("./core/context.js");
        const s=appStore.snapshot();
        return appStore.source.positionAt(s[role],s.cursorM);
      },role);
      assert.equal(Number(await circle.getAttribute("cx")), p.x);
      assert.equal(Number(await circle.getAttribute("cy")), -p.y);
      assert.deepEqual((await state()).range,range);
    }
    await panel.locator(".event-zone").selectOption("1");
    assert.equal(await circle.isVisible(),false);
    const section = await page.evaluate(async () => {
      const {appStore} = await import("./core/context.js");
      const {measuredEvents} = await import("./data/measured-events.js");
      const pair = measuredEvents(appStore.source.analysis)[1];
      return [pair.startM,pair.endM];
    });
    await panel.locator(".show-section").click();
    await assertCursor();
    const focused = await state();
    assert.equal(focused.cursorM,section[1]);
    assert.deepEqual(focused.range,section);
    assert.equal(focused.playback.playing,false);
    assert.ok(focused.nativeCamera.zoom>1);
    for(const [i,edge] of ["start","end"].entries())
      assert.equal(Number(await page.locator("#real-range-"+edge).inputValue()),section[i]);
    assert.ok(await page.locator("[data-native-range]").evaluateAll(paths=>{
      const v=document.querySelector("#native-scene").viewBox.baseVal;
      return paths.every(path=>{
        const b=path.getBBox();
        return b.width>0 && b.x>=v.x && b.y>=v.y && b.x+b.width<=v.x+v.width && b.y+b.height<=v.y+v.height;
      });
    }));
    await shot("section-focus");
    await panel.locator(":scope > summary").click();
    await command("setAnalysisRange",range);
    await page.locator("#native-fit").click();
    await command("seekDistance",[1000]);
  });
  await check(
    "B-time seek, graph keyboard, range highlights and playback share one cursor",
    async () => {
      await command("seekTime", [8.321]);
      await assertCursor();
      const old = (await state()).cursorM;
      await page.locator("#plot-speed").press("ArrowRight");
      assert.equal((await state()).cursorM, old + 10);
      await assertCursor();
      await command("setAnalysisRange", [300, 600]);
      await page.waitForTimeout(30);
      const range = await page
        .locator("[data-native-range=a]")
        .getAttribute("d");
      assert.ok(range.length > 0);
      assert.ok(
        range.length <
          (await page.locator("[data-native-path=a]").getAttribute("d")).length,
      );
      await page.locator("[data-real-range=full]").click();
      await page.locator("#rate").selectOption("2");
      await page.locator("#play").click();
      const start = (await state()).playback.timeS;
      const cursorPaint = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const cursor = document.querySelector("#plot-speed [data-cursor]");
            let samples = 0,
              duplicates = 0;
            const observer = new MutationObserver((records) => {
              const current = cursor.getAttribute("x1");
              samples += records.length;
              duplicates += records.filter(
                (record) => record.oldValue === current,
              ).length;
            });
            observer.observe(cursor, {
              attributeFilter: ["x1"],
              attributeOldValue: true,
            });
            setTimeout(() => {
              observer.disconnect();
              resolve({ samples, duplicates });
            }, 230);
          }),
      );
      assert.ok(cursorPaint.samples > 0);
      assert.equal(
        cursorPaint.duplicates,
        0,
        "published REAL cursor repainted twice",
      );
      await page.locator("#play").click();
      assert.ok((await state()).playback.timeS > start);
      await assertCursor();
    },
  );
  await check(
    "Follow A/B, mouse pan, wheel and keyboard change camera without cursor/range changes",
    async () => {
      const before = await state();
      await page.locator("#native-follow").selectOption("a");
      await page.waitForTimeout(30);
      assert.equal((await state()).nativeCamera.mode, "follow");
      const follow = await page.evaluate(async () => {
        const { appStore } = await import("./core/context.js");
        return {
          camera: appStore.snapshot().nativeCamera,
          point: appStore.source.positionAt(
            appStore.state.a,
            appStore.state.cursorM,
          ),
        };
      });
      assert.equal(follow.camera.cx, follow.point.x);
      assert.equal(follow.camera.cy, -follow.point.y);
      await page.locator("#native-follow").selectOption("b");
      await shot("native-follow");
      await page.locator("#native-scene").scrollIntoViewIfNeeded();
      const b = await page.locator("#native-scene").boundingBox();
      await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.6, {
        steps: 5,
      });
      await page.mouse.up();
      assert.equal((await state()).nativeCamera.mode, "manual");
      await page.mouse.wheel(0, -100);
      await page.locator("#native-scene").press("ArrowLeft");
      await page.locator("#native-scene").press("+");
      await shot("native-manual-zoom");
      const after = await state();
      assert.equal(after.cursorM, before.cursorM);
      assert.deepEqual(after.range, before.range);
      assert.ok(after.nativeCamera.zoom > 1);
      await page.locator("#native-scene").press("Home");
      assert.equal((await state()).nativeCamera.mode, "fit");
    },
  );
  await check(
    "Mini-map shares raw geometry and camera viewport; navigation does not seek",
    async () => {
      for (const r of ["a", "b"])
        assert.equal(
          await page.locator(`[data-mini-path=${r}]`).getAttribute("d"),
          await page.locator(`[data-native-path=${r}]`).getAttribute("d"),
        );
      const before = await state();
      await page.locator("#native-mini").click({ position: { x: 50, y: 40 } });
      assert.equal((await state()).nativeCamera.mode, "manual");
      assert.equal((await state()).cursorM, before.cursorM);
      assert.deepEqual((await state()).range, before.range);
      await page.locator("#native-mini").press("Home");
    },
  );
  await check(
    "Visible series refit, hidden marker and geometry; repeated views use cached pair",
    async () => {
      const requests = await page.evaluate(
        () =>
          window.__fixture.client.calls.filter(
            (c) => c.action === "native-trajectory",
          ).length,
      );
      await page.locator("#real-series-b").uncheck();
      assert.equal(
        await page.locator("[data-native-marker=b]").isVisible(),
        false,
      );
      await page.locator("#real-series-a").uncheck();
      assert.equal(await page.locator("#native-scene").isVisible(), false);
      for (const id of ["fit", "follow", "plus", "minus"])
        assert.equal(await page.locator(`#native-${id}`).isDisabled(), true);
      await page.locator("#real-series-b").check();
      assert.equal(await page.locator("#native-fit").isEnabled(), true);
      assert.equal(await page.locator("#native-follow").isEnabled(), true);
      await page.locator("#real-series-a").check();
      await page.locator("#native-follow").selectOption("b");
      const camera = (await state()).nativeCamera;
      await page.locator("#real-channel").selectOption("brake");
      assert.deepEqual((await state()).nativeCamera, camera);
      await mode("pitwall");
      await mode("map");
      assert.deepEqual((await state()).nativeCamera, camera);
      await settled();
      assert.equal(
        await page.evaluate(
          () =>
            window.__fixture.client.calls.filter(
              (c) => c.action === "native-trajectory",
            ).length,
        ),
        requests,
      );
      await assertCursor();
    },
  );
  await check(
    "Touch controls; Chromium native two-finger pinch and pan preserve analysis",
    async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator("#native-scene").scrollIntoViewIfNeeded();
      const before = await state();
      await page.locator("#native-plus").tap();
      if (engine === "chromium") {
        await page.locator("#native-scene").scrollIntoViewIfNeeded();
        const r = await page.locator("#native-scene").boundingBox(),
          x = r.x + r.width / 2,
          y = r.y + r.height / 2,
          cdp = await context.newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [
            { x: x - 25, y, id: 1 },
            { x: x + 25, y, id: 2 },
          ],
        });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            { x: x - 50, y: y + 10, id: 1 },
            { x: x + 50, y: y + 10, id: 2 },
          ],
        });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await cdp.detach();
        assert.ok((await state()).nativeCamera.zoom > 1.25);
        report.touch =
          "Chromium CDP two-finger pinch + translation and tap passed";
      }
      assert.equal((await state()).cursorM, before.cursorM);
      assert.deepEqual((await state()).range, before.range);
      await page.setViewportSize({ width: 1440, height: 900 });
    },
  );
  await check(
    "Swap updates identities and releases old geometry without resetting valid mathematical contracts",
    async () => {
      await page.locator("#play").click();
      assert.equal((await state()).playback.playing, true);
      await page.locator("#swap-real-pair").click();
      await settled();
      const s = await state();
      assert.equal(s.a, "2");
      assert.equal(s.b, "1");
      assert.deepEqual(s.spatialStatus.pair, {
        sessionId: s.source.id,
        a: "2",
        b: "1",
      });

      assert.equal(s.playback.playing, false);
      await command("seekDistance", [1000]);
      await assertCursor();
    },
  );
  await check(
    "Missing samples hide markers, split paths, freeze Follow; graph failure remains independent",
    async () => {
      await fixture("gap");
      assert.equal((await state()).spatialStatus.phase, "partial");
      await command("seekDistance", [390]);
      await page.locator("#native-follow").selectOption("a");
      await page.waitForTimeout(25);
      const previous = (await state()).nativeCamera;
      await command("seekDistance", [400]);
      await page.waitForTimeout(25);
      assert.equal(
        await page.locator("[data-native-marker=a]").isVisible(),
        false,
      );
      assert.equal((await state()).nativeCamera.cx, previous.cx);
      assert.equal((await state()).nativeCamera.cy, previous.cy);
      assert.match(
        await page.locator("#native-follow-status").innerText(),
        /приостановлено/,
      );
      assert.equal(
        (await page.locator("[data-native-path=a]").getAttribute("d")).split(
          " M",
        ).length - 1,
        2,
      );
      await shot("native-gap");
    },
  );
  await check(
    "Unavailable, single-path and incompatible-pair cases preserve graphs without DEMO substitution",
    async () => {
      for (const [variant, phase, paths] of [
        ["missing", "unavailable", 0],
        ["jump", "unavailable", 0],
        ["missing-a", "partial", 1],
        ["incompatible", "partial", 1],
      ]) {
        await fixture(variant);
        assert.equal((await state()).spatialStatus.phase, phase);
        assert.equal(await page.locator("[data-native-path]").count(), paths);
        assert.equal(await page.locator(".real-plot").count(), 5);
        assert.equal(await page.locator("#track-workspace,#map").count(), 0);
        await command("seekDistance", [1000]);
        if (variant === "jump") await shot("native-invalid");
        if (variant === "incompatible") {
          await page.locator("#real-series-a").uncheck();
          assert.match(
            await page.locator("#native-position-status").innerText(),
            /доступны: A/,
          );
          assert.equal(await page.locator("#real-series-b").isChecked(), true);
          assert.equal(
            await page.locator("#plot-speed [data-lap=b]").count(),
            1,
          );
          await page.locator("#real-series-a").check();
        }
      }
      await shot("native-partial");
    },
  );
  await check("Section card separates speed growth from pedal input and withholds missing values", async () => {
    const panel = page.locator(".native-events");
    await fixture("section");
    await panel.locator(":scope > summary").click();
    await checkSectionSelector(panel);
    assert.match(await panel.locator(".section-result").innerText(),/8,8 км.ч медленнее/);
    const acceleration = panel.locator('[data-point="accelerationM"][data-role="a"]');
    await acceleration.click();
    assert.equal((await state()).cursorM,133);
    await assertCursor();
    await panel.locator(".section-pedals summary").click();
    await panel.locator('[data-point="sustainedThrottleM"][data-role="a"]').click();
    assert.equal((await state()).cursorM,130);
    await assertCursor();
    await fixture("section-gap");
    await panel.locator(":scope > summary").click();
    await checkSectionSelector(panel);
    assert.match(await panel.locator(".section-result").innerText(), /Недостаточно данных/);
    assert.equal(await panel.locator('[data-point="minSpeedAtM"][data-role="a"]').count(),0);
    assert.equal(await acceleration.count(),0);
    assert.equal(await panel.locator('[data-point="minSpeedAtM"][data-role="b"]').count(),1);
    await shot("section-incomplete");
    await command("setAnalysisRange",[110,175]);
    await mode("pitwall");
    await mode("map");
    await settled();
    assert.equal(await panel.evaluate((el) => el.open), true);
    await checkSectionSelector(panel);
    assert.match(await panel.locator("option:checked").innerText(),/График.*110,0.*175,0/);
    await panel.locator(".show-section").click();
    assert.equal((await state()).cursorM,175);
    assert.deepEqual((await state()).range,[110,175]);
    await assertCursor();
  });
  await check(
    "Top losses: five non-overlapping sections, narrow layout and shared card/map/chart selection",
    async () => {
      await fixture("losses");
      const list = page.locator(".native-losses");
      const rows = list.locator("button");
      await list.locator("summary").click();
      await rows.first().waitFor();
      assert.equal(await rows.count(), 5);
      assert.deepEqual(await rows.locator("strong").allTextContents(), [
        "+0,109 с",
        "+0,104 с",
        "+0,103 с",
        "+0,099 с",
        "+0,095 с",
      ]);
      assert.doesNotMatch(await list.innerText(), /поворот|DEMO/i);
      for (const [width, height] of [
        [1440, 900],
        [390, 844],
        [320, 640],
      ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => scrollTo(0, 0));
        await page.waitForTimeout(100);
        assert.ok(
          await list.evaluate(
            (el) =>
              document.documentElement.scrollWidth <= innerWidth &&
              el.scrollWidth <= el.clientWidth + 1 &&
              [...el.querySelectorAll("button")].every(
                (b) =>
                  b.getBoundingClientRect().height >= 44 &&
                  b.scrollWidth <= b.clientWidth + 1,
              ),
          ),
        );
        const name = "losses-" + width + ".png";
        await page.screenshot({
          path: path.join(out, name),
          clip: await list.boundingBox(),
          fullPage: true,
        });
        report.screenshots.push(name);
      }
      await page.locator("#play").click();
      await rows.first().tap();
      const card = page.locator(".native-events");
      await checkSectionSelector(card);
      assert.equal(await card.evaluate((el) => el.open), true);
      assert.equal(await card.locator(".event-zone").inputValue(), "1");
      assert.match(
        await card.locator(".section-result").innerText(),
        /B теряет 0,109 с/,
      );
      assert.equal((await state()).playback.playing, false);
      await assertCursor();
      await page.setViewportSize({ width: 1440, height: 900 });
      await rows.last().click();
      const focused = await state();
      assert.equal(await card.locator(".event-zone").inputValue(), "2");
      assert.match(
        await card.locator(".section-result").innerText(),
        /B теряет 0,095 с/,
      );
      assert.deepEqual(focused.range, [530, 720]);
      assert.equal(focused.cursorM, 720);
      assert.ok(focused.nativeCamera.zoom > 1);
      assert.equal(await page.locator("#real-range-start").inputValue(), "530");
      assert.equal(await page.locator("#real-range-end").inputValue(), "720");
      await assertCursor();
      assert.equal(await rows.last().getAttribute("aria-current"), "true");
      const heading = card.locator(":scope > summary");
      await heading.click();
      await card.locator(".event-zone").waitFor({ state: "detached" });
      await heading.click();
      await checkSectionSelector(card);
      assert.equal(await card.locator(".event-zone").inputValue(), "2");
      await shot("losses-selected");
      await page.locator("#swap-real-pair").click();
      await settled();
      assert.equal((await state()).a, "2");
      await list.locator("summary").click();
      await list.locator("p").waitFor();
      assert.equal(await rows.count(), 0);
      assert.match(await list.innerText(), /B не проигрывает A/);
    },
  );
  await check(
    "Top losses: incomplete coverage and no matched episodes",
    async () => {
      const list = page.locator(".native-losses");
      for (const variant of ["losses-partial", "losses-none"]) {
        await fixture(variant);
        await list.locator("summary").click();
        await list.locator("p").waitFor();
        if (variant === "losses-partial") {
          assert.equal(await list.locator("button").count(), 2);
          assert.deepEqual(await list.locator("strong").allTextContents(), [
            "+0,095 с",
            "+0,087 с",
          ]);
          await list.locator("button").first().click();
          assert.deepEqual((await state()).range, [530, 720]);
          await assertCursor();
        } else {
          assert.equal(await list.locator("button").count(), 0);
          assert.match(await list.innerText(), /Недостаточно данных/);
          assert.equal(await page.locator("#track-workspace").count(), 0);
        }
      }
    },
  );
  await check(
    "Ranked navigation keeps one selection across the list, map and charts after swapping a mixed pair",
    async () => {
      await page.setViewportSize({ width: 320, height: 640 });
      await fixture("losses-mixed");
      const list = page.locator(".native-losses"),
        card = page.locator(".native-events");
      const rows = list.locator("button");
      const forward = card.locator('[data-loss-step="1"]');
      const back = card.locator('[data-loss-step="-1"]');
      const toList = card.locator("[data-back-to-losses]");
      for (const [a, starts, amounts] of [
        ["1", [1030, 1280, 1780, 1530], ["0,312", "0,308", "0,297", "0,276"]],
        ["2", [280, 530, 780, 30], ["0,109", "0,095", "0,090", "0,087"]],
      ]) {
        assert.equal((await state()).a, a);
        await list.locator("summary").click();
        await rows.first().waitFor();
        assert.equal(await rows.count(), starts.length);
        assert.deepEqual(
          await rows.locator("strong").allTextContents(),
          amounts.map((value) => "+" + value + " с"),
        );
        await rows.first().tap();
        await checkSectionSelector(card);
        for (let i = 0; i < starts.length; i++) {
          if (i) await forward.tap();
          assert.equal(
            await toList.innerText(),
            `К списку · ${i + 1} из ${starts.length}`,
          );
          assert.equal(await back.isDisabled(), i === 0);
          assert.equal(await forward.isDisabled(), i === starts.length - 1);
          assert.equal(await rows.nth(i).getAttribute("aria-current"), "true");
          assert.equal(await list.locator('[aria-current="true"]').count(), 1);
          const snapshot = await state();
          assert.equal(snapshot.range[0], starts[i]);
          assert.equal(snapshot.cursorM, snapshot.range[1]);
          assert.equal(
            Number(await page.locator("#real-range-end").inputValue()),
            snapshot.range[1],
          );
          assert.equal(
            await card.locator(".section-result strong").innerText(),
            `B теряет ${amounts[i]} с`,
          );
          assert.ok(
            await card
              .locator(".loss-navigation")
              .evaluate(
                (el) =>
                  el.scrollWidth <= el.clientWidth &&
                  [...el.children].every(
                    (b) =>
                      b.offsetHeight >= 44 &&
                      b.offsetWidth >= 44 &&
                      b.scrollWidth <= b.clientWidth + 1,
                  ),
              ),
          );
          await assertCursor();
        }
        await back.press("Enter");
        const previous = await state();
        assert.equal(previous.range[0], starts[2]);
        await list.locator("summary").click();
        await toList.click();
        assert.ok(
          await rows
            .nth(2)
            .evaluate(
              (el) =>
                document.activeElement === el &&
                el.getBoundingClientRect().top > 60 &&
                el.getBoundingClientRect().bottom <= innerHeight,
            ),
        );
        assert.deepEqual((await state()).range, previous.range);
        assert.equal((await state()).cursorM, previous.cursorM);
        if (a === "1") {
          const swap = page.locator("#swap-real-pair");
          if (!(await swap.isVisible())) await page.locator(".pair-toggle").click();
          await swap.click();
          await settled();
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    },
  );
  await check(
    "A ranked section survives channel and tab changes, supports graph selections and clears on swap",
    async () => {
      await fixture("losses");
      const list = page.locator(".native-losses");
      const card = page.locator(".native-events");
      const summary = page.locator("#graph-section-time");
      const details = card.locator(".section-pedals");
      await list.locator("summary").click();
      await list.locator("button").nth(1).click();
      await details.locator("summary").click();
      await details.locator("table").waitFor();
      const original = await state();
      await card.locator(".show-charts").click();
      assert.equal(await summary.innerText(), "B теряет 0,104 с");
      await page.locator("#real-channel").selectOption("brake");
      await mode("pitwall");
      await mode("map");
      await settled();
      for (const element of [list, card, details])
        assert.equal(await element.evaluate((el) => el.open), true);
      assert.equal(await list.locator("button").nth(1).getAttribute("aria-current"), "true");
      assert.deepEqual((await state()).range, original.range);
      assert.equal((await state()).cursorM, original.cursorM);
      assert.deepEqual((await state()).nativeCamera, original.nativeCamera);
      await page.locator("[data-real-range=left]").click();
      const custom = await state();
      assert.notDeepEqual(custom.range, original.range);
      await page.locator("[data-compare-range]").click();
      assert.match(await card.locator("option:checked").innerText(), /График/);
      assert.equal(await card.locator(".section-result strong").innerText(), await summary.innerText());
      assert.equal((await state()).cursorM, custom.cursorM);
      await card.locator("[data-resume-loss]").click();
      assert.deepEqual((await state()).range, original.range);
      assert.equal((await state()).cursorM, original.cursorM);
      assert.equal(await card.locator("[data-back-to-losses]").innerText(), "К списку · 2 из 5");
      await assertCursor();
      await page.locator("#swap-real-pair").click();
      await settled();
      assert.equal(await list.evaluate((el) => el.open), false);
      assert.equal(await card.evaluate((el) => el.open), false);
      assert.equal((await state()).nativeReview.lastRank, undefined);
    },
  );
  await check(
    "Pit Wall ranks measured sections without loading coordinates and can focus hidden signals",
    async () => {
      await fixture("losses-no-coordinates", 201, "pitwall");
      const list = page.locator(".native-losses");
      const card = page.locator(".native-events");
      const rows = list.locator("[data-loss-index]");
      await page.locator("[data-open-losses]").click();
      await rows.first().waitFor();
      assert.equal(await rows.count(), 5);
      await rows.last().click();
      await checkSectionSelector(card);
      assert.deepEqual((await state()).range, [530, 720]);
      assert.equal((await state()).cursorM, 720);
      assert.equal(await card.locator(".show-section").count(), 0);
      assert.equal(await page.locator("#graph-section-time").innerText(), "B теряет 0,095 с");
      assert.equal(await page.locator("#real-interval-delta").innerText(), "+0,095 с");
      await page.locator('[data-popover="real-channels"]').click();
      await page.locator('[data-real-signal="brake"]').uncheck();
      assert.equal(await page.locator("#plot-brake").count(), 0);
      await card.locator(".section-pedals summary").click();
      await card.locator('[data-point="startM"][data-role="a"]').click();
      assert.equal((await state()).cursorM, 530);
      assert.equal(await page.evaluate(() => document.activeElement.id), "plot-brake");
      assert.equal(await page.locator("#plot-brake").count(), 1);
      await assertCursor();
      await card.locator('[data-point="exitM"][data-role="b"]').click();
      assert.equal((await state()).cursorM, 720);
      assert.equal(await page.evaluate(() => document.activeElement.id), "plot-speed");
      assert.equal(await page.evaluate(() => window.__fixture.client.calls.some(
        call => call.action === "native-trajectory"
      )), false);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.locator("[data-compare-range]").click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot("pitwall-section-mobile");
      await page.setViewportSize({ width: 1440, height: 900 });
      await mode("map");
      await settled();
      assert.equal((await state()).spatialStatus.phase, "unavailable");
      assert.equal(await page.locator("[data-native-path], #track-workspace").count(), 0);
      assert.equal(await card.locator(".show-section").count(), 0);
      assert.equal(await rows.count(), 5);
      await rows.first().click();
      assert.equal((await state()).range[0], 280);
      assert.equal((await state()).cursorM, (await state()).range[1]);
      await assertCursor();
    },
  );
  await check(
    "Overview opens the same loss in Pit Wall and the map fits it once without seeking again",
    async () => {
      await fixture("losses-partial", 201, "overview");
      const overview = page.locator(".overview-losses");
      assert.match(await overview.innerText(), /2 из 3/);
      assert.equal(await overview.locator("button").count(), 2);
      await overview.locator("button").first().press("Enter");
      const card = page.locator(".pitwall-review .native-events");
      await card.locator(".event-zone").waitFor({ state: "attached" });
      assert.equal(await card.evaluate(el => el.open), true);
      assert.equal(await card.locator(".section-result strong").innerText(), "B теряет 0,095 с");
      assert.deepEqual((await state()).range, [530, 720]);
      assert.equal((await state()).cursorM, 720);
      assert.equal((await state()).spatialStatus.phase, "idle");
      await command("seekDistance", [620]);
      await mode("map");
      await settled();
      const focused = await state();
      assert.equal(focused.cursorM, 620);
      assert.equal(focused.nativeReview.fitPending, false);
      assert.ok(focused.nativeCamera.zoom > 1);
      assert.deepEqual(focused.nativeCamera.section, { startM: 530, endM: 720 });
      await assertCursor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => {
        const scene = document.querySelector("#native-scene");
        const bounds = scene.getBoundingClientRect();
        const view = scene.viewBox.baseVal;
        return Math.abs(view.width / view.height - bounds.width / bounds.height) < 1e-4 &&
          [...document.querySelectorAll("[data-native-range]")].every(path => {
            const b = path.getBBox();
            return b.width > 0 && b.x >= view.x && b.y >= view.y &&
              b.x + b.width <= view.x + view.width && b.y + b.height <= view.y + view.height;
          });
      });
      await page.locator("#native-plus").click();
      const manual = (await state()).nativeCamera;
      assert.equal(manual.section, undefined);
      await mode("pitwall");
      await mode("map");
      await settled();
      assert.deepEqual((await state()).nativeCamera, manual);
      assert.equal((await state()).cursorM, 620);
      await mode("overview");
      assert.equal(await overview.locator('[aria-current="true"]').count(), 1);
      await shot("overview-losses-mobile");
      await page.setViewportSize({ width: 1440, height: 900 });
      await fixture("losses-none", 201, "overview");
      assert.equal(await overview.locator("button").count(), 0);
      assert.match(await overview.innerText(), /Недостаточно данных/);
      assert.equal((await state()).nativeReview.selection, undefined);
    },
  );
  await check(
    "Heat preview leaves cursor and camera intact, then opens the same A/B interval",
    async () => {
      await fixture("losses-mixed");
      const heat = page.locator(".time-heat");
      const slider = heat.locator("input");
      const value = heat.locator(".heat-value strong");
      const before = await state();
      assert.equal(await page.locator("#native-heat path").count(), 0);
      await heat.locator("summary").click();
      await page.locator("#native-heat path").first().waitFor({ state: "attached" });
      await slider.press("End");
      assert.match(await value.innerText(), /B теряет/);
      await slider.press("Home");
      const gain = await value.innerText();
      assert.match(gain, /B выигрывает/);
      const preview = await state();
      assert.equal(preview.cursorM, before.cursorM);
      assert.deepEqual(preview.range, before.range);
      assert.deepEqual(preview.nativeCamera, before.nativeCamera);
      await shot("time-heatmap");
      await heat.locator(".heat-compare").click();
      const chosen = await state();
      assert.equal(chosen.cursorM, chosen.range[1]);
      assert.equal(chosen.playback.playing, false);
      assert.equal(chosen.range[0], chosen.analysisStatus.bounds[0]);
      assert.ok(chosen.range[1] - chosen.range[0] <= 50);
      assert.equal(await slider.inputValue(), "0");
      assert.equal(await page.locator(".section-result strong").innerText(), gain);
      await assertCursor();
      await mode("pitwall");
      await slider.waitFor();
      assert.equal(await value.innerText(), gain);
      await page.setViewportSize({ width: 320, height: 640 });
      await heat.locator('[aria-label="Следующий отрезок"]').tap();
      assert.equal(await slider.inputValue(), "1");
      await heat.locator(".heat-resume").tap();
      assert.equal(await slider.inputValue(), "0");
      assert.ok(await heat.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
        [...el.querySelectorAll("button")].every(b => b.getBoundingClientRect().height >= 44)));
      await shot("time-heatmap-mobile");
      await page.setViewportSize({ width: 1440, height: 900 });
    },
  );
  await check(
    "Heat gaps cannot be compared and missing coordinates leave a distance strip only",
    async () => {
      await fixture("losses-partial");
      const heat = page.locator(".time-heat");
      await heat.locator("summary").click();
      const gap = heat.locator(".heat-bands .heat-gap").first();
      await gap.waitFor();
      const index = await gap.evaluate(el => [...el.parentElement.children].indexOf(el));
      await heat.locator("input").evaluate((el, i) => {
        el.value = String(i);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }, index);
      assert.equal(await heat.locator(".heat-value strong").innerText(), "Недостаточно данных");
      assert.ok(await heat.locator(".heat-compare").isDisabled());
      assert.equal(await page.locator(`[data-heat-index="${index}"]`).count(), 0);
      await fixture("losses-no-coordinates");
      assert.equal(await heat.evaluate(el => el.open), false);
      await heat.locator("summary").click();
      await heat.locator("input").press("Home");
      assert.match(await heat.locator(".heat-value strong").innerText(), /B теряет/);
      assert.equal(await page.locator("#native-heat path").count(), 0);
      await heat.locator(".heat-compare").click();
      assert.equal(await page.locator(".native-events .show-section").count(), 0);
      await assertCursor();
    },
  );
  await check(
    "Measured corner review shows shared splits, focuses delta and restores the whole episode",
    async () => {
      await fixture("section", 201, "pitwall");
      const card = page.locator(".native-events");
      await card.locator(":scope > summary").click();
      await checkSectionSelector(card);
      assert.equal(await card.locator(".corner-brake").count(), 2);
      assert.equal(await card.locator(".corner-minimum").count(), 2);
      assert.equal(await card.locator(".corner-rise").count(), 2);
      assert.match(await card.locator('[data-role="b"][data-point="accelerationM"] .corner-diff').innerText(), /Δ \+/);
      const splits = card.locator("[data-corner-part]");
      assert.ok(await splits.count() >= 2);
      await page.locator('[data-popover="real-channels"]').click();
      await page.locator('[data-real-signal="delta"]').uncheck();
      assert.equal(await page.locator("#plot-delta").count(), 0);
      await splits.first().click();
      const first = await state();
      const { selection, deltaPart } = first.nativeReview;
      assert.deepEqual(first.range, [selection.startM, selection.endM]);
      assert.equal(first.cursorM, deltaPart.endM);
      assert.equal(deltaPart.startM, selection.startM);
      assert.equal(await page.evaluate(() => document.activeElement.id), "plot-delta");
      const highlight = page.locator("#plot-delta [data-corner-highlight]");
      assert.ok(Number(await highlight.getAttribute("width")) > 0);
      await assertCursor();
      await splits.last().click();
      assert.equal((await state()).cursorM, selection.endM);
      assert.ok((await state()).nativeReview.deltaPart.startM > selection.startM);
      await shot("corner-time-splits");
      await command("setAnalysisRange", [110, 175]);
      await page.locator("[data-compare-range]").click();
      assert.equal(await highlight.count(), 0);
      assert.equal(await card.locator(".corner-timeline").count(), 0);
      await card.locator("[data-enclosing-episode]").click();
      assert.deepEqual((await state()).range, first.range);
      assert.equal((await state()).cursorM, selection.endM);
      await page.setViewportSize({ width: 320, height: 640 });
      await card.locator(".section-pedals summary").tap();
      assert.ok(await card.evaluate(el =>
        el.scrollWidth <= el.clientWidth + 1 &&
        [...el.querySelectorAll("button")].every(b =>
          b.getBoundingClientRect().height >= 44 && b.scrollWidth <= b.clientWidth + 1)));
      await shot("corner-detail-mobile");
      await page.setViewportSize({ width: 1440, height: 900 });
      await fixture("section-gap");
      await card.locator(":scope > summary").click();
      await checkSectionSelector(card);
      assert.equal(await card.locator(".identity-a .corner-rise").count(), 0);
      assert.equal(await card.locator(".identity-b .corner-rise").count(), 1);
      assert.doesNotMatch(await card.locator(".corner-parts").innerText(), /начало разгона/);
    },
  );
  await check(
    "Pending/cancel/retry/failure; stale pair and source completions cannot publish",
    async () => {
      await fixture("delayed");
      await page.locator("#native-cancel").click();
      await page.evaluate(() => window.__releaseNative());
      await settled();
      assert.equal((await state()).spatialStatus.phase, "cancelled");
      assert.equal(await page.locator("[data-native-path]").count(), 0);
      await page.locator("#native-retry").click();
      await page.waitForTimeout(30);
      await page.evaluate(() => window.__releaseNative());
      await settled();
      assert.equal((await state()).spatialStatus.phase, "ready");
      await fixture("delayed");
      await page.locator("#swap-real-pair").click();
      await page.evaluate(() => {
        window.__releaseNative();
        window.__releaseNative = null;
      });
      await page.waitForFunction(() => !!window.__releaseNative);
      await page.evaluate(() => window.__releaseNative());
      await settled();
      assert.equal((await state()).spatialStatus.pair.a, "2");
      await fixture("delayed");
      await page.evaluate(
        () => (window.__staleNative = window.__releaseNative),
      );
      await fixture("normal");
      await page.evaluate(() => window.__staleNative());
      await settled();
      assert.equal((await state()).spatialStatus.pair.a, "1");
      await fixture("failed");
      assert.equal((await state()).spatialStatus.phase, "failed");
      assert.doesNotMatch(
        await page.locator("main").innerText(),
        /PRIVATE SENTINEL/,
      );
      assert.equal(await page.locator(".real-plot").count(), 5);
    },
  );
  await check(
    "Representative long synthetic workload: one preparation, bounded lookup, stable geometry during playback",
    async () => {
      const start = performance.now();
      await fixture("normal", 5001);
      const loadMs = performance.now() - start;
      assert.equal((await state()).spatialStatus.phase, "ready");
      assert.equal((await state()).spatialStatus.pairAvailable, true);
      const metrics = await page.evaluate(async () => {
        const { appStore } = await import("./core/context.js"),
          t = appStore.source.trajectory;
        window.__nativeRenderCounts = { serializationCalls: 0 };
        const original = t.pathData;
        t.pathData = (...args) => {
          window.__nativeRenderCounts.serializationCalls++;
          return original(...args);
        };
        const a = performance.now();
        for (let i = 0; i < 10000; i++) {
          appStore.source.positionAt("1", i % 2000);
          appStore.source.positionAt("2", i % 2000);
        }
        return {
          points: t.summary.points,
          aPoints: t.paths.a.samples.length,
          bPoints: t.paths.b.samples.length,
          profilePoints: appStore.source.analysis.profiles["1"].samples.length,
          requestMs: t.summary.metrics.requestMs,
          adaptationMs: t.summary.metrics.adaptationMs,
          engineMs: t.summary.metrics.preparationMs,
          lookup20000Ms: performance.now() - a,
        };
      });
      const d = await page.locator("[data-native-path=a]").getAttribute("d");
      await command("seekTime", [10]);
      await page.locator("#play").click();
      await page.waitForTimeout(250);
      await page.locator("#play").click();
      assert.equal(
        await page.locator("[data-native-path=a]").getAttribute("d"),
        d,
      );
      metrics.loadAndRenderMs = loadMs;
      metrics.requests = await page.evaluate(
        () =>
          window.__fixture.client.calls.filter(
            (c) => c.action === "native-trajectory",
          ).length,
      );
      assert.equal(metrics.requests, 1);
      assert.ok(metrics.aPoints >= 5001 && metrics.bPoints >= 5001);
      assert.equal(
        await page.evaluate(
          () => window.__nativeRenderCounts.serializationCalls,
        ),
        0,
      );
      report.performance.push(metrics);
      await assertCursor();
    },
  );
  await check(
    "Repeated replacement and DEMO restoration release spatial arrays and mounted resources",
    async () => {
      for (let i = 0; i < 3; i++) {
        await page.evaluate(
          () => (window.__oldSource = window.__fixture.source),
        );
        await fixture("normal");
        assert.equal(
          await page.evaluate(
            () =>
              window.__oldSource.trajectory === null &&
              window.__oldSource.analysis === null,
          ),
          true,
        );
      }
      await page.evaluate(() => (location.hash = "sessions"));
      await page.locator("main [data-action=use-demo]").click();
      await mode("map");
      assert.equal((await state()).source.mode, "demo");
      assert.equal(await page.locator("#track-workspace").count(), 1);
      assert.equal(await page.locator("#native-map-host").count(), 0);
      await fixture();
      assert.equal(await page.locator("#track-workspace").count(), 0);
      await page.evaluate(() =>
        dispatchEvent(new PageTransitionEvent("pagehide")),
      );
      assert.equal(
        await page.evaluate(() => window.__fixture.source.trajectory),
        null,
      );
    },
  );
  await check(
    "No page errors, external requests, personal persistence or service-worker cache",
    async () => {
      assert.deepEqual(report.errors, []);
      assert.deepEqual(report.prohibitedRequests, []);
      const storage = await page.evaluate(async () => ({
        caches: await caches.keys(),
        sw: (await navigator.serviceWorker.getRegistrations()).length,
        db:
          typeof indexedDB.databases === "function"
            ? (await indexedDB.databases()).length
            : 0,
      }));
      assert.deepEqual(storage, { caches: [], sw: 0, db: 0 });
    },
  );
  report.status = "passed";
} catch (e) {
  report.status = "failed";
  report.failure = { message: e.message, stack: e.stack };
  await shot("failure").catch(() => {});
  process.exitCode = 1;
  console.error(e);
} finally {
  await fs.writeFile(
    path.join(out, "report.json"),
    JSON.stringify(report, null, 2),
  );
  await context.close();
  await new Promise((r) => server.close(r));
}
