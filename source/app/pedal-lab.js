import { createPedalInput } from "./data/pedal-input.js";
import {
  PEDAL_POLICY as rules,
  demoSamples,
  evaluateAttempt,
  measuredTarget,
  practiceTarget,
  sampleAt,
} from "./data/pedal-training.js";
import { lossReview } from "./data/measured-events.js";

const fmt = (n, digits = 0) => n.toFixed(digits).replace(".", ",");
const percent = (v) => (Number.isFinite(v) ? fmt(100 * v) + " %" : "—");
const time = (t) => fmt(t, 2) + " с";
const raw = (n) => (Number.isFinite(n) ? fmt(n, 2) : "—");
const prompt = "Нажми тормоз, чтобы начать";
const exercises = { hold: "Пять нажатий", record: "Повтор поворота" };

export function pedalHTML() {
  return `<section class="pedal-lab" data-pedal-phase="idle">
    <header class="pedal-title">
      <h1>Pedal Lab</h1>
      <button id="pedal-back" type="button">← К телеметрии</button>
    </header>
    <div class="pedal-toolbar">
      <div role="group" class="pedal-modes" aria-label="Упражнение с тормозом">
        ${Object.entries(exercises)
          .map(
            ([key, name]) =>
              `<button type="button" data-pedal-exercise="${key}">${name}</button>`,
          )
          .join("")}
      </div>
      <label hidden id="pedal-choices">Участок A/B<select id="pedal-section"></select></label>
      <span id="pedal-source"></span>
    </div>
    <p id="pedal-warning" class="demo-banner" hidden></p>
    <section class="panel pedal-work" aria-labelledby="pedal-status">
      <div class="pedal-heading">
        <div>
          <h2 role="status" id="pedal-status">${prompt}</h2>
          <p id="pedal-goal"></p>
        </div>
        <div class="pedal-reading"><span id="pedal-device">Сигнал тормоза</span><strong id="pedal-live">—</strong></div>
      </div>
      <div class="pedal-legend">
        <span class="pedal-target-key">Цель <b id="pedal-level"></b></span>
        <span class="pedal-live-key" id="pedal-trace-label">Педаль</span>
        <span id="pedal-time"></span>
      </div>
      <div id="pedal-plot">
        <svg role="img" aria-label="Сигнал тормоза в процентах по времени в секундах. Пунктир — цель, сплошная линия — попытка.">
          <g class="pedal-grid"></g>
          <path class="pedal-target-path" />
          <path class="pedal-live-path" />
          <g class="pedal-head">
            <line/><circle r="5"/>
          </g>
        </svg>
      </div>
      <div class="pedal-controls">
        <div role="group" class="pedal-actions" aria-label="Попытка">
          <button type="button" id="pedal-start" class="primary" hidden>Начать отсчёт</button>
          <button type="button" id="pedal-demo">Запустить DEMO</button>
          <button type="button" id="pedal-real" hidden>К педали</button>
          <button type="button" id="pedal-stop" hidden>Остановить</button>
          <button type="button" id="pedal-adjust" hidden>Уточнить ось</button>
        </div>
        <p id="pedal-hint" role="status"></p>
      </div>
      <section id="pedal-result" aria-label="Результат попытки" aria-live="polite" data-complete="false">
        <div class="pedal-result-title">
          <h3 id="pedal-score-title">Результат</h3>
          <div id="pedal-count" aria-hidden="true"></div>
        </div>
        <dl>
          <div><dt>Отклонение пика</dt><dd id="pedal-peak">—</dd></div>
          <div><dt>Отпускание</dt><dd id="pedal-release">—</dd></div>
          <div><dt>Повторяемость за 5 попыток</dt><dd id="pedal-repeat">—</dd></div>
        </dl>
      </section>
    </section>
    <details class="pedal-drawer" id="pedal-settings">
      <summary>Вход тормоза и калибровка</summary>
      <p id="pedal-options-status" role="status"></p>
      <label class="pedal-axis-label">Тормоз<select id="pedal-axis"></select></label>
      <div class="pedal-settings-row">
        <label class="check"><input id="pedal-invert" type="checkbox"> Инверсия</label>
        <label class="pedal-zone-label">Мёртвая зона, %<input id="pedal-zone" type="number" min="0" max="25" step="1" value="0" inputmode="numeric"></label>
        <button type="button" id="pedal-rest">Запомнить ноль</button>
        <button type="button" id="pedal-full">Запомнить максимум</button>
        <button type="button" id="pedal-reset">Сбросить профиль</button>
      </div>
      <p id="pedal-range"></p>
      <p>Если диапазон неверный, зафиксируй ноль при отпущенной педали, затем максимум при полном нажатии. При доступном локальном хранилище профиль сохранится в этом браузере. Закрой настройки, чтобы начать.</p>
    </details>
    <details class="pedal-drawer">
      <summary>Как читать результат</summary>
      <p>Цель и попытка отсчитываются от общего старта. Начало — сигнал от ${percent(rules.onset)}, отпускание — ниже ${percent(rules.release)}. Оба порога должны удерживаться ${time(rules.sustainS)}. Сравниваем пик с целью в процентных пунктах и время отпускания в секундах.</p>
      <p>Повторяемость показывает стандартное отклонение сигнала на общей шкале времени. Меньше — стабильнее. Берём пять последних полных попыток с одной целью и одним входом. DEMO считается отдельно. При разрыве дольше ${time(rules.maxGapS)} оценки нет.</p>
      <p>Проценты показывают ход сигнала. Упражнение не моделирует сцепление. Сырые попытки остаются в памяти вкладки.</p>
    </details>
  </section>`;
}

function signalPlot(stage) {
  const svg = stage.querySelector("svg");
  const grid = svg.querySelector(".pedal-grid");
  const goal = svg.querySelector(".pedal-target-path");
  const line = svg.querySelector(".pedal-live-path");
  const head = svg.querySelector(".pedal-head");
  const cursor = head.querySelector("line"),
    dot = head.querySelector("circle");
  let width,
    height,
    target,
    visible = [];
  const x = (t) => 53 + ((width - 77) * t) / target.durationS;
  const y = (v) => 20 + (height - 56) * (1 - v);
  const points = (list) =>
    list
      .map(
        ({ t, value }, i) =>
          (i ? "L" : "M") + x(t).toFixed(2) + " " + y(value).toFixed(2),
      )
      .join("");
  function trace(list) {
    visible = list;
    line.setAttribute("d", points(list));
    head.style.display = list.length ? "" : "none";
    if (!list.length) return;
    const { t, value } = list.at(-1);
    head.setAttribute("transform", "translate(" + x(t) + " 0)");
    dot.setAttribute("cy", y(value));
  }
  function fit() {
    if (!target) return;
    width = Math.max(180, stage.clientWidth);
    height = Math.max(150, stage.clientHeight);
    const ticks = Math.max(2, Math.min(8, Math.floor((width - 77) / 74)));
    const labels = [];
    for (const value of [0, 0.25, 0.5, 0.75, 1]) {
      labels.push(
        `<line x1="${x(0)}" x2="${x(target.durationS)}" y1="${y(value)}" y2="${y(value)}"/><text x="43" y="${y(value) + 4}" text-anchor="end">${percent(value)}</text>`,
      );
    }
    for (let i = 0; i <= ticks; i++) {
      const t = (i * target.durationS) / ticks;
      labels.push(
        `<line x1="${x(t)}" x2="${x(t)}" y1="${y(0)}" y2="${y(1)}"/><text x="${x(t)}" y="${height - 12}" text-anchor="${i === ticks ? "end" : "middle"}">${time(t)}</text>`,
      );
    }
    grid.innerHTML = labels.join("");
    cursor.setAttribute("y1", y(1));
    cursor.setAttribute("y2", y(0));
    goal.setAttribute("d", points(target.samples));
    trace(visible);
  }
  const observer = new ResizeObserver(fit);
  observer.observe(stage);
  return {
    trace,
    setTarget(next) {
      target = next;
      visible = [];
      fit();
    },
    dispose: () => observer.disconnect(),
  };
}

function showResult(get, score, demo) {
  get("result").dataset.complete = String(!!score);
  get("score-title").textContent = score
    ? (demo ? "DEMO · " : "") +
      "Последняя попытка · " +
      score.count +
      " из " +
      rules.runs
    : "Результат";
  get("count").innerHTML = Array.from(
    { length: rules.runs },
    (_, i) => `<i class="${i < (score?.count || 0) ? "filled" : ""}"></i>`,
  ).join("");
  const peak = score?.peakDeltaPP;
  get("peak").textContent = score
    ? (peak >= 0.05 ? "+" : "") + fmt(peak, 1) + " п. п."
    : "—";
  const dt = score?.releaseDeltaS;
  get("release").textContent = score
    ? Math.abs(dt) < 0.0005
      ? "Вовремя"
      : fmt(Math.abs(dt), 3) + " с " + (dt < 0 ? "раньше" : "позже")
    : "—";
  get("repeat").textContent = Number.isFinite(score?.repeatabilityPP)
    ? fmt(score.repeatabilityPP, 1) + " п. п."
    : score
      ? "Мало попыток"
      : "—";
}

// Profile changes are manual. Never infer the range from an exercise peak.
function settings(get, input, cancel) {
  const panel = get("settings"),
    axis = get("axis");
  let signature,
    note = "";
  const configure = (change, message) => {
    cancel();
    note = change() ? "" : message;
  };
  panel.ontoggle = () => {
    note = "";
    if (panel.open) cancel();
  };
  get("adjust").onclick = () => {
    panel.open = true;
    panel.querySelector("summary").focus();
    panel.scrollIntoView({ block: "center" });
  };
  axis.onchange = () =>
    configure(() => input.select(axis.value), "Выбери доступную ось.");
  get("invert").onchange = (e) =>
    configure(
      () => input.configure({ inverted: e.target.checked }),
      "Сначала уточни диапазон.",
    );
  get("zone").onchange = (e) =>
    configure(
      () =>
        e.target.validity.valid &&
        input.configure({ deadZone: e.target.valueAsNumber / 100 }),
      "Укажи целое число от 0 до 25.",
    );
  get("rest").onclick = () =>
    configure(() => input.calibrate("rest"), "Выбери ось тормоза.");
  get("full").onclick = () =>
    configure(
      () => input.calibrate("full"),
      "Слишком малый ход. Зафиксируй ноль и нажми педаль полностью.",
    );
  get("reset").onclick = () =>
    configure(() => {
      input.reset();
      return true;
    });
  return (reading) => {
    if (!panel.open) return;
    const { options, profile, message } = reading;
    const key = options.map((o) => o.key).join(",");
    if (signature !== key) {
      signature = key;
      axis.replaceChildren(
        new Option("Выбери ось", ""),
        ...options.map((o) => new Option(o.label, o.key)),
      );
      axis.options[0].disabled = true;
    }
    if (axis.value !== (profile?.key || "")) axis.value = profile?.key || "";
    axis.disabled = !options.length;
    const active = options.find((o) => o.key === profile?.key);
    const full = Number.isFinite(profile?.full);
    get("rest").disabled = get("zone").disabled = !profile;
    get("full").disabled = !Number.isFinite(profile?.rest);
    get("invert").disabled = !full;
    get("invert").checked = !!profile?.inverted;
    if (document.activeElement !== get("zone"))
      get("zone").value = fmt((profile?.deadZone || 0) * 100);
    const range = profile
      ? "Вход " +
        raw(active?.raw) +
        " · Ноль " +
        raw(profile.rest) +
        " · Максимум " +
        raw(profile.full)
      : "";
    if (get("range").textContent !== range) get("range").textContent = range;
    if (get("options-status").textContent !== (note || message))
      get("options-status").textContent = note || message;
  };
}

// A session only retains comparable complete trials. Device settings are
// persisted by the adapter. Exercise samples never go into the report/store.
function sections(analysis, selection) {
  const result = [];
  if (selection) result.push({ ...selection });
  if (!analysis) return result;
  const { losses, episodes } = lossReview(analysis);
  const seen = new Set(result.map((p) => [p.startM, p.endM].join("/")));
  for (const { startM, endM } of [...losses, ...episodes]) {
    const key = [startM, endM].join("/");
    if (!seen.has(key)) {
      result.push({ startM, endM });
      seen.add(key);
    }
  }
  return result;
}

export function mountPedal(root, store, back) {
  const host = root.querySelector(".pedal-lab");
  if (!host) return () => {};
  const get = (id) => host.querySelector("#pedal-" + id);
  const text = (id, value) => {
    const el = get(id);
    if (el.textContent !== value) el.textContent = value;
  };
  const { source, state } = store;
  const analysis = source.analysis;
  const choices = sections(analysis, state.pedalTarget);
  const section = get("section");
  section.replaceChildren(
    ...choices.map(
      (p, i) =>
        new Option(fmt(p.startM, 1) + "–" + fmt(p.endM, 1) + " м", String(i)),
    ),
  );
  const modes = [...host.querySelectorAll("[data-pedal-exercise]")];
  const plot = signalPlot(get("plot"));
  const practice = practiceTarget();
  let storage;
  try {
    storage = window.localStorage;
  } catch {
    /* optional */
  }
  const input = createPedalInput({ storage });
  const history = new Map();
  function clearHardware() {
    for (const key of history.keys())
      if (!key.endsWith("|demo")) history.delete(key);
  }
  let mode = state.pedalTarget ? "record" : "hold";
  let target = practice,
    demo = false,
    reading,
    phase = "idle",
    frame;
  let clock = 0,
    batch = 0,
    samples = [],
    simulation = [],
    seriesKey,
    readyForPress = true;
  let demoStep = 0,
    connected = true,
    lastPoll = 0,
    preview = [],
    previewStart = 0;
  let unavailable = false;
  const active = () =>
    ["countdown", "running", "arming", "rest"].includes(phase);
  const setPhase = (p) => (host.dataset.pedalPhase = phase = p);
  const seriesSize = () => (mode === "hold" ? rules.runs : 1);
  const realReady = () => reading?.status === "ready";
  const setReading = (value) => text("live", percent(value));

  function controls() {
    const busy = active();
    get("demo").hidden = busy;
    get("real").hidden = busy || !demo;
    get("start").hidden = busy || demo || !realReady() || get("settings").open;
    get("stop").hidden = !busy;
    get("adjust").hidden = busy || demo || reading?.status !== "ambiguous";
    get("settings").hidden = demo;
    get("choices").hidden = mode !== "record" || !choices.length;
    section.disabled = busy;
    for (const button of modes) {
      button.disabled = busy;
      button.setAttribute(
        "aria-pressed",
        String(mode === button.dataset.pedalExercise),
      );
    }
    text("trace-label", demo ? "Попытка DEMO" : "Педаль");
    text("device", demo ? "DEMO · тормоз" : "Сигнал тормоза");
    text("demo", demo ? "Ещё раз · DEMO" : "Запустить DEMO");
    host.dataset.pedalInput = demo ? "demo" : "gamepad";
    const warning = unavailable
      ? (choices.length
          ? "Нет однозначного эталона или полной кривой тормоза на участке. "
          : "Выбери участок в карточке сравнения A/B. ") +
        "Доступен учебный шаблон."
      : "";
    const notice = [
      warning,
      demo
        ? "DEMO · Сигнал попытки синтетический. Педали не используются."
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    text("warning", notice);
    get("warning").hidden = !notice;
  }

  function reset(message = "") {
    setPhase(message ? "aborted" : "idle");
    samples = [];
    preview = [];
    simulation = [];
    batch = 0;
    lastPoll = 0;
    readyForPress = !realReady() || reading.value < rules.release;
    plot.trace([]);
    text("time", "0,00 / " + time(target.durationS));
    showResult(get, null, demo);
    setReading(demo ? null : reading?.value);
    text("status", message || prompt);
    controls();
  }
  function choose() {
    const requested = choices[Number(section.value)];
    const recorded =
      mode === "record" ? measuredTarget(analysis, requested) : null;
    target = recorded || practice;
    unavailable = mode === "record" && !recorded;
    const lap = recorded?.lapId === analysis?.summary.pair.a ? "A" : "B";
    text(
      "source",
      recorded
        ? (recorded.synthetic ? "TEST" : "Запись LMU") +
            " · " +
            lap +
            " · круг " +
            recorded.lapId
        : "Учебный шаблон · 70 %",
    );
    text(
      "goal",
      recorded
        ? "Повтори торможение более быстрого круга на участке. Отпускание на " +
            time(target.releaseS) +
            "."
        : (mode === "hold" ? "Пять раз дойди" : "Дойди") +
            " до 70 %, удержи и плавно отпусти.",
    );
    text("level", percent(target.peak));
    plot.setTarget(target);
    reset();
  }
  function countdown(now) {
    setPhase("countdown");
    clock = now + 3000;
    samples = [];
    plot.trace([]);
    text("time", "0,00 / " + time(target.durationS));
    text("status", "Старт через 3 с");
    controls();
  }
  function begin(isDemo, now) {
    if (!isDemo && !realReady()) return;
    if (get("settings").open) get("settings").open = false;
    demo = isDemo;
    const p = reading?.profile;
    seriesKey =
      mode + "|" + target.key + "|" + (demo ? "demo" : JSON.stringify(p));
    batch = 0;
    showResult(get, null, demo);
    readyForPress = false;
    preview = [];
    if (demo) setReading(null);
    if (!demo && reading.value >= rules.release) {
      setPhase("arming");
      text("status", "Отпусти тормоз для отсчёта");
      controls();
    } else countdown(now);
  }
  function beginRun() {
    setPhase("running");
    samples = [];
    if (demo) simulation = demoSamples(target, demoStep);
    text(
      "status",
      mode === "hold"
        ? "Нажатие " + (batch + 1) + " из " + seriesSize()
        : "Повтори торможение",
    );
  }
  function finish(now) {
    const records = history.get(seriesKey) || [];
    const score = evaluateAttempt(target, samples, records);
    if (!score.ok) {
      reset(score.reason);
      return;
    }
    if (!history.has(seriesKey) && history.size >= 10)
      history.delete(history.keys().next().value);
    history.set(seriesKey, [...records, score.record].slice(-rules.runs));
    if (demo) demoStep = (demoStep + 1) % rules.runs;
    batch++;
    showResult(get, score, demo);
    if (batch < seriesSize()) {
      setPhase("rest");
      text("status", "Отпусти тормоз · следующее нажатие через 1 с");
      clock = now + 1000;
    } else {
      setPhase("done");
      text(
        "status",
        mode === "hold" ? "Пять нажатий выполнены" : "Попытка завершена",
      );
      controls();
    }
  }
  function previewReading(now, value) {
    if (!preview.length || now - previewStart > target.durationS * 1000) {
      previewStart = now;
      preview = [];
    }
    preview.push({ t: (now - previewStart) / 1000, value });
    plot.trace(preview);
  }
  function run(now) {
    const elapsed = (now - clock) / 1000,
      t = Math.min(target.durationS, elapsed);
    if (demo) {
      // The synthetic curve has its own sample times. Display refresh never
      // changes the measured peak or release used for a score.
      samples = simulation.filter((p) => p.t <= t);
      const value = sampleAt(simulation, t);
      plot.trace(
        samples.at(-1)?.t === t ? samples : [...samples, { t, value }],
      );
      setReading(value);
    } else {
      const current = { t: elapsed, value: reading.value };
      if (samples.length && elapsed <= samples.at(-1).t) return;
      if (elapsed > target.durationS && samples.length) {
        const value = sampleAt([samples.at(-1), current], target.durationS);
        if (!Number.isFinite(value))
          return reset("Сигнал прерван. Попытка остановлена без оценки.");
        samples.push({ t, value });
      } else samples.push(current);
      plot.trace(samples);
    }
    text("time", fmt(t, 2) + " / " + time(target.durationS));
    if (elapsed >= target.durationS) finish(now);
  }
  const updateSettings = settings(get, input, () => {
    if (!demo) {
      clearHardware();
      reset();
    }
  });
  function tick() {
    if (
      !connected ||
      !host.isConnected ||
      source !== store.source ||
      source.analysis !== analysis
    )
      return;
    const now = performance.now();
    const previous = reading?.status;
    if (!demo) {
      reading = input.poll(now);
      setReading(reading.value);
      if (previous !== reading.status) controls();
      if (reading.status === "disconnected") {
        clearHardware();
        reset(reading.message);
        readyForPress = false;
      } else if (active() && !realReady()) {
        reset("Потерян сигнал. Оценки нет.");
      } else if (
        active() &&
        lastPoll &&
        now - lastPoll > rules.maxGapS * 1000
      ) {
        reset("Сигнал прерван. Попытка остановлена без оценки.");
      }
      lastPoll = now;
      updateSettings(reading);
      if (get("settings").open) {
        text("status", "Проверка сигнала");
        text("hint", reading.message);
        if (realReady()) previewReading(now, reading.value);
      } else if (realReady() && !active()) {
        if (reading.value < rules.release) readyForPress = true;
        if (readyForPress && reading.value >= rules.onset) begin(false, now);
      }
    }
    if (phase === "arming") {
      previewReading(now, reading.value);
      if (reading.value < rules.release) countdown(now);
    }
    if (phase === "countdown" || phase === "rest") {
      const seconds = Math.ceil((clock - now) / 1000);
      if (seconds <= 0) beginRun();
      else if (phase === "countdown")
        text("status", "Старт через " + seconds + " с");
    }
    if (phase === "running") run(now);
    if (!get("settings").open) {
      const hint =
        phase === "countdown" || phase === "rest"
          ? "Начни с отпущенной педали. Жди начала линии."
          : phase === "running"
            ? "Следуй пунктирной линии по времени."
            : demo
              ? "Можно повторить демонстрацию или вернуться к педали."
              : phase === "done" && realReady()
                ? "Нажми тормоз для нового отсчёта."
                : reading?.message || "";
      text("hint", hint === prompt ? "Двигай только тормоз." : hint);
    }
    if (connected) frame = requestAnimationFrame(tick);
  }
  get("back").onclick = back;
  get("stop").onclick = () => reset("Попытка остановлена без оценки.");
  get("demo").onclick = () => begin(true, performance.now());
  get("real").onclick = () => {
    demo = false;
    reset();
  };
  get("start").onclick = () => begin(false, performance.now());
  get("settings").addEventListener("toggle", () => {
    if (!demo && !get("settings").open) reset();
  });
  for (const el of modes)
    el.onclick = () => {
      mode = el.dataset.pedalExercise;
      demo = false;
      choose();
    };
  section.onchange = () => {
    demo = false;
    choose();
  };
  const hide = () => {
    if (document.hidden && active())
      reset("Попытка остановлена при уходе со страницы.");
  };
  document.addEventListener("visibilitychange", hide);
  choose();
  tick();
  return () => {
    connected = false;
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", hide);
    plot.dispose();
    input.dispose();
    history.clear();
  };
}
