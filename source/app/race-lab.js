import { raceModel, planRace } from "./data/race-lab.js";
import { escapeHTML as esc } from "./sessions.js";

// Only presentation preferences live here. The source owns the session and
// never outlives the recording. Changing the active pair keeps its lap history.
const views = new WeakMap();
const pageSize = 40;
const finite = Number.isFinite;
const fmt = (x, n = 2) =>
  finite(x)
    ? x.toLocaleString("ru-RU", {
        minimumFractionDigits: n,
        maximumFractionDigits: n,
      })
    : "—";
const amount = (x, unit, n = 2) => (finite(x) ? fmt(x, n) + " " + unit : "—");
const signed = (x, unit = "с", n = 3) =>
  finite(x) ? (x > 0 ? "+" : "") + amount(x, unit, n) : "—";
const lapTime = (x) => {
  if (!finite(x)) return "—";
  const ms = Math.round(1000 * x);
  return (
    Math.floor(ms / 60000) +
    ":" +
    String(Math.floor(ms / 1000) % 60).padStart(2, "0") +
    "," +
    String(ms % 1000).padStart(3, "0")
  );
};
const selected = (ok) => (ok ? " selected" : "");
const disabled = (ok) => (ok ? " disabled" : "");
const pitKinds = {
  estimated: "Предполагаемый",
  confirmed: "Подтверждённый",
  manual: "Вручную",
};
const fields = {
  laps: "Осталось, круги",
  minutes: "Осталось, мин",
  paceS: "Темп, с/круг",
  fuelL: "В баке сейчас, л",
  tankL: "Объём бака, л",
  burnL: "Расход, л/круг",
  highBurnL: "Высокий, л/круг",
  reserveL: "Резерв на финише, л",
  pitLossS: "Потеря на пите, с",
};
const delayNames = ["Пит сейчас", "Через круг", "Через два"];
const numeric = (value) =>
  /^\d+(?:[.,]\d+)?$/.test(value.trim())
    ? Number(value.replace(",", "."))
    : null;

function defaults(m) {
  const stint = m.stints.at(-1);
  return {
    ...(m.demo
      ? { laps: 8, minutes: 15, reserveL: 2, tankL: 70, pitLossS: 28 }
      : {}),
    paceS: stint?.medianS,
    burnL: stint?.burnL,
    highBurnL: stint?.highBurnL,
    fuelL: stint?.lastFuelL,
  };
}
function view(store) {
  const owner = store.source;
  const d = owner.descriptor;
  let v = views.get(owner);
  if (!v || d.id !== v.id) {
    v = {
      id: d.id,
      excluded: new Set(),
      pits: undefined,
      a: 1,
      b: 2,
      start: 0,
      scroll: 0,
      tableScroll: 0,
      mode: "laps",
      manual: {},
      delay: 0,
      zoom: null,
      activePit: null,
      channels: false,
    };
    v.model = raceModel(d);
    views.set(owner, v);
  }
  return v;
}

function overview(v) {
  const { laps, pits, stints, channels } = v.model;
  const data = [
    ["Круги", laps.length],
    ["В расчёте", laps.filter((l) => l.included).length],
    ["Стинты", stints.length],
    ["Границы питов", pits.length],
  ];
  const status = {
    available: "Есть",
    partial: "С пропусками",
    unavailable: "Нет данных",
  };
  return `<div class="rl-head"><dl class="rl-summary">${data.map(([k, x]) => `<div><dt>${k}</dt><dd>${x}</dd></div>`).join("")}</dl>
    <details class="rl-channels" ${v.channels ? "open" : ""}><summary>Каналы и единицы</summary>
      <dl>${channels.map((c) => `<div><dt>${esc(c.label)}${c.unit ? " · " + esc(c.unit) : ""}</dt><dd>${status[c.status]}</dd></div>`).join("")}</dl>
    </details></div>`;
}
function domain(v) {
  const n = v.model.laps.length;
  const width = v.zoom === null ? n : Math.min(n, 6);
  const left =
    v.zoom === null
      ? 0
      : Math.max(0, Math.min(n - width, Math.floor(v.zoom - width / 2)));
  return { left, width, x: (i) => (100 * (i - left)) / width };
}

// Each measured segment has its own lap interval. A missing fuel value
// breaks the line; jumps are only drawn where a refill was actually recorded.
function graph(v, fuel) {
  const { laps } = v.model;
  const { left, width, x } = domain(v);
  const points = [];
  for (let i = left; i < left + width; i++) {
    const lap = laps[i];
    if (
      i > left &&
      (laps[i - 1].number === null || lap.number !== laps[i - 1].number + 1)
    )
      points.push([i, null]);
    if (fuel) {
      points.push([i, lap.fuelStartL], [i + 1, lap.fuelEndL]);
    } else points.push([i + 0.5, lap.timeS]);
  }
  const values = points.map((p) => p[1]).filter(finite);
  const label = fuel ? "Топливо, л" : "Темп, с";
  if (!values.length)
    return `<div class="rl-missing"><strong>${label}</strong>${fuel ? "Нет отсчётов топлива. Для прогноза укажите расход вручную." : "На этих кругах нет времени."}</div>`;
  const low = values.reduce((a, b) => Math.min(a, b)),
    high = values.reduce((a, b) => Math.max(a, b));
  const y = (n) => (high === low ? 50 : 92 - (84 * (n - low)) / (high - low));
  let line = "",
    draw = false,
    dots = "";
  for (const [i, value] of points) {
    if (!finite(value)) {
      draw = false;
      continue;
    }
    const px = (x(i) * 10).toFixed(2),
      py = y(value).toFixed(2);
    line += (draw ? "L" : "M") + px + " " + py;
    draw = true;
    if (width <= 60)
      dots += `<i class="rl-point" style="left:${px / 10}%;top:${py}%"></i>`;
  }
  const axis =
    high === low
      ? fmt(high)
      : `<span>${fmt(high)}</span><span>${fmt(low)}</span>`;
  return `<div class="rl-plot ${fuel ? "rl-fuel" : "rl-pace"}"><span class="rl-scale">${axis}</span>
    <div class="rl-clip"><div class="rl-trace"><svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="${label}, значения по кругам в таблице">
      <path d="${line}" vector-effect="non-scaling-stroke"/></svg>${dots}</div></div></div>`;
}
function timeline(v) {
  const { laps, pits } = v.model;
  if (!laps.length)
    return "<p>Нет кругов для анализа стинтов. Пит-стратегию можно рассчитать вручную.</p>";
  const { x, left, width } = domain(v);
  const index = new Map(laps.map((lap, i) => [lap.id, i]));
  let markers = "",
    last = -Infinity;
  const active = pits.find((p) => p.after === v.activePit);
  const chosen = x(index.get(active?.after) + 1);
  // At high density keep all pit lines. The selector always offers every pit.
  for (const p of pits) {
    const after = index.get(p.after);
    const pct = x(after + 1);
    if (pct <= 0 || pct >= 100) continue;
    const pick = active === p;
    const show =
      pick || (pct - last >= 24 && (!active || Math.abs(pct - chosen) >= 24));
    if (show) last = pct;
    const pos = Math.min(88, Math.max(12, pct));
    markers += `<div class="rl-line ${pick ? "is-active" : ""}" style="left:${pct}%"></div>`;
    if (show)
      markers += `<button type="button" data-race-pit="${esc(p.after)}" aria-pressed="${pick}" aria-label="${pitKinds[p.kind]} пит после круга ${laps[after].number ?? "—"}" style="left:${pos}%">Пит ${laps[after].number ?? "—"}${p.kind === "estimated" ? " ?" : p.kind === "manual" ? " ✎" : ""}</button>`;
  }
  let ticks = "";
  const step = Math.ceil(width / 8);
  for (let i = left; i < left + width; i += step)
    ticks += `<span style="left:${x(i + 0.5)}%">${laps[i].number ?? "—"}</span>`;
  return `<div class="rl-legend"><strong class="rl-pace">Темп, с</strong><strong class="rl-fuel">Топливо, л</strong><span>${v.model.demo ? "DEMO" : "По записи"} · круги ${laps[left].number ?? "—"}–${laps[left + width - 1].number ?? "—"}</span>
      ${v.zoom !== null ? "<button data-race-reset-zoom>Весь заезд</button>" : ""}</div>
    <div class="rl-board"><div class="rl-board-inner">
      ${active ? `<div class="rl-highlight" style="left:${chosen - 100 / width}%;width:${200 / width}%"></div>` : ""}
      ${graph(v, false)}${graph(v, true)}
      <div class="rl-ticks"><b>Круг</b>${ticks}</div>${markers}
    </div></div>`;
}
function pitEditor(v) {
  const { pits, laps } = v.model;
  if (laps.length < 2) return "";
  const byId = new Map(laps.map((l) => [l.id, l]));
  const p = pits.find((p) => p.after === v.activePit);
  const a = byId.get(p?.after),
    b = byId.get(p?.before);
  const roles =
    a?.inLap && b?.outLap
      ? `заезд ${a.number ?? "—"}, выезд ${b.number ?? "—"}`
      : `между кругами ${a?.number ?? "—"} и ${b?.number ?? "—"}`;
  const taken = new Set(pits.map((p) => p.after));
  const options = laps
    .slice(0, -1)
    .map(
      (l) =>
        `<option value="${esc(l.id)}"${selected(l.id === p?.after)}${disabled(taken.has(l.id) && l.id !== p?.after)}>После круга ${l.number ?? "—"}</option>`,
    )
    .join("");
  return `<div class="rl-editor">
    ${pits.length ? `<label>Пит<select data-race-jump><option value="">Показать на шкале</option>${pits.map((p) => `<option value="${esc(p.after)}"${selected(p.after === v.activePit)}>Круг ${byId.get(p.after).number ?? "—"} · ${pitKinds[p.kind].toLowerCase()}</option>`).join("")}</select></label>` : ""}
    <label>${p ? "Перенести границу" : "Новая граница"}<select data-race-move>${p ? "" : '<option value="">Выберите круг</option>'}${options}</select></label>
    ${p ? "<button data-race-delete>Убрать</button><button data-race-new>Другой пит</button>" : ""}
    ${v.pits !== undefined ? "<button data-race-restore>Вернуть исходные</button>" : ""}
    </div>
    <p class="rl-caption">${p ? `${pitKinds[p.kind]} пит · ${roles}. ${esc(p.reason)}` : pits.length ? "Нажмите метку пита, чтобы приблизить заезд и выезд." : "Границы питов не определены. При необходимости укажите их вручную."}</p>`;
}

function comparison(v) {
  const { stints, comparable, reason } = v.model;
  if (!stints.length) return "";
  const pair = comparable && stints.length > 1;
  const a = stints[v.a - 1],
    b = pair ? stints[v.b - 1] : null;
  const select = (key) =>
    `<label class="rl-select">Стинт ${pair ? key.toUpperCase() : ""}<select data-race-stint="${key}">${stints.map((s) => `<option value="${s.index}"${selected(v[key] === s.index)}>${s.index} · кр. ${s.laps[0].number ?? "—"}–${s.laps.at(-1).number ?? "—"}</option>`).join("")}</select></label>`;
  const metrics = [
    ["Медиана", "medianS", lapTime, "с", 3],
    ["Разброс", "spreadS", (x) => amount(x, "с", 3), "с", 3],
    ["Изменение", "changeS", (x) => signed(x), "с", 3],
    ["Расход", "burnL", (x) => amount(x, "л"), "л", 2],
  ];
  const count = (s) => s.used.length + " / " + s.laps.length;
  return `<h2>Стинты</h2>
    <div class="rl-compare-select">${select("a")}${pair ? select("b") : ""}</div>
    ${!pair ? `<p class="rl-caption">${esc(reason || "Для сравнения нужны два сопоставимых стинта.")}</p>` : ""}
    <table class="rl-stats"><thead><tr><th>Показатель</th><th>${pair ? "A" : "Стинт " + a.index}</th>${pair ? "<th>B</th><th>B − A</th>" : ""}</tr></thead>
    <tbody><tr><th>В расчёте</th><td>${count(a)}</td>${pair ? `<td>${count(b)}</td><td>—</td>` : ""}</tr>
    ${metrics.map(([label, key, format, unit, n]) => `<tr><th>${label}</th><td>${format(a[key])}</td>${pair ? `<td>${format(b[key])}</td><td>${finite(a[key]) && finite(b[key]) ? signed(b[key] - a[key], unit, n) : "—"}</td>` : ""}</tr>`).join("")}</tbody></table>
    <p class="rl-caption">Разброс — разница между 75-м и 25-м процентилями. Изменение — медиана второй половины минус первая. Расход в литрах на круг. Прочерк означает нехватку данных.</p>`;
}

function lapTable(v) {
  const { laps, demo } = v.model;
  if (!laps.length) return "";
  const current = v.model.pits.find((p) => p.after === v.activePit);
  // Keep the exit lap in view if a selected stop sits on a page boundary.
  let end = Math.min(v.start + pageSize, laps.length);
  if (current && laps[end]?.id === current.before) end++;
  return `<div class="rl-flex"><h2>Круги</h2>
      ${laps.length > pageSize ? `<div class="row"><button data-race-page="-1" aria-label="Предыдущие круги"${disabled(!v.start)}>←</button>${v.start + 1}–${end} из ${laps.length}<button data-race-page="1" aria-label="Следующие круги"${disabled(end >= laps.length)}>→</button></div>` : ""}
    </div>
    <p class="rl-caption">Отметьте круги для расчёта. Нажмите номер для разбора${demo ? " · в DEMO доступны 1–3" : ""}.</p>
    <div class="rl-table-scroll">
    <table class="rl-table"><thead><tr><th>Учесть</th><th>Круг</th><th>Время</th><th>Статус</th><th>Остаток, л</th><th>Расход, л</th></tr></thead>
    <tbody>${laps
      .slice(v.start, end)
      .map((l) => {
        const possible = !demo || l.number <= 3;
        const p = v.model.pits.find(
          (p) => p.after === l.id || p.before === l.id,
        );
        const tags = [l.inLap ? "Заезд" : null, l.outLap ? "Выезд" : null]
          .filter(Boolean)
          .map(
            (title) =>
              title +
              (p?.kind === "estimated"
                ? " ?"
                : p?.kind === "manual"
                  ? " · вручную"
                  : ""),
          );
        if (!l.complete) tags.push("Неполный");
        if (l.refuel) tags.push("Дозаправка");
        if (l.excluded) tags.push("Исключён");
        if (!l.eligible && !tags.length) tags.push(l.reason || "Нет допуска");
        const linked =
          current &&
          [current.after, current.before].includes(l.id) &&
          (l.inLap || l.outLap);
        return `<tr ${linked ? 'class="rl-linked"' : ""}>
        <td><label><input type="checkbox" data-race-include="${esc(l.id)}" aria-label="Учесть круг ${l.number ?? "—"}" ${l.included ? "checked" : ""}${disabled(!l.eligible)}></label></td>
        <th scope="row">${possible ? `<button data-race-lap="${esc(l.id)}" aria-label="Открыть круг ${l.number ?? "—"}">${l.number ?? "—"} ↗</button>` : (l.number ?? "—")}</th>
        <td>${lapTime(l.timeS)}</td><td>Стинт ${l.stint}${tags.length ? `<small>${esc(tags.join(" · "))}</small>` : ""}</td>
        <td data-label="Остаток, л">${fmt(l.fuelEndL)}</td><td data-label="Расход, л">${fmt(l.burnL)}</td></tr>`;
      })
      .join("")}</tbody></table></div>`;
}

function sourceHint(v, key) {
  if (Object.hasOwn(v.manual, key)) return "Вручную";
  if (!finite(defaults(v.model)[key])) return "Укажите вручную";
  if (["laps", "minutes", "reserveL", "tankL", "pitLossS"].includes(key))
    return "Допущение DEMO";
  const label = {
    burnL: "среднее",
    highBurnL: "максимум",
    paceS: "медиана",
    fuelL: "последний отсчёт",
  }[key];
  return (v.model.demo ? "DEMO" : "По записи") + " · " + label;
}
function fieldValue(v, key) {
  const fallback = defaults(v.model)[key];
  return (
    v.manual[key] ??
    (finite(fallback) ? String(+fallback.toFixed(4)).replace(".", ",") : "")
  );
}
function plannerInputs(v) {
  const input = (key) => `<label>${fields[key]}
      <input type="text" autocomplete="off" inputmode="${key === "laps" ? "numeric" : "decimal"}" data-race-input="${key}" placeholder="—" value="${esc(fieldValue(v, key))}">
      <small data-race-source="${key}">${sourceHint(v, key)}</small></label>`;
  return `<div class="rl-fields"><label>До финиша<select data-race-input="mode"><option value="laps"${selected(v.mode === "laps")}>Круги</option><option value="time"${selected(v.mode === "time")}>Время</option></select></label>
    ${input(v.mode === "laps" ? "laps" : "minutes")}
    ${["fuelL", "tankL", "burnL", "highBurnL", "reserveL", "pitLossS", "paceS"].map(input).join("")}</div>
    <p class="rl-caption">Темп и расход берём из последнего стинта, если есть данные. Ручные значения сохраняются при исключении кругов.</p>
    <button data-race-clear>Сбросить ручной ввод</button>`;
}

function resultCell(r) {
  const finish = r.delay >= r.laps;
  const message = {
    unreachable: finish ? "Не доехать до финиша" : "Не доехать до пита",
    capacity: finite(r.finishL) ? "Не хватит резерва" : "Не хватит бака",
    finished: r.shortfallL > 0 ? "Финиш без полного резерва" : "Финиш до пита",
    ok: "Хватит до финиша",
  }[r.status];
  return `<div class="rl-result">
    <strong class="${r.shortfallL > 0 ? "warn" : "accent"}">${message}</strong>
    ${r.shortfallL > 0 ? `<span>Не хватает ${amount(r.shortfallL, "л")}</span>` : ""}
    ${
      r.reach
        ? `<span>${finish ? "Без пита" : "До пита хватит · " + amount(r.arrivalL, "л") + " при въезде"}</span>
      ${!finish ? `<span>Долить <b>${amount(r.fillL, "л")}</b></span>` : ""}
      <span>Финиш <b>${amount(r.finishL, "л")}</b></span>
      <span>Потеря на пите ${amount(r.costS, "с", 1)}</span>
      ${finite(r.totalS) ? `<span>Всего ${lapTime(r.totalS)}</span>` : ""}`
        : ""
    }</div>`;
}

function forecast(inputs, normal, high) {
  const projection = (r, kind) => {
    const k = Math.min(r.delay, r.laps);
    const x = (i) => (1000 * i) / r.laps;
    const y = (fuel) => 94 - (88 * fuel) / inputs.tankL;
    let d = "M0 " + y(inputs.fuelL);
    if (!r.reach) d += "L" + x(inputs.fuelL / r.burnL) + " " + y(0);
    else {
      d += "L" + x(k) + " " + y(r.arrivalL) + "V" + y(r.arrivalL + r.fillL);
      if (finite(r.finishL)) d += "L1000 " + y(r.finishL);
      else d += "L" + x(k + (r.arrivalL + r.fillL) / r.burnL) + " " + y(0);
    }
    return `<path class="rl-${kind}" d="${d}" vector-effect="non-scaling-stroke"/>`;
  };
  return `<div class="rl-projection">
    <div class="rl-legend"><strong>Прогноз топлива, л</strong><span class="rl-usual">Обычный расход</span><span class="rl-high">Высокий</span></div>
    <div class="rl-plot"><span class="rl-scale"><span>${fmt(inputs.tankL, 1)}</span><span>0</span></span>
    <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="Прогноз объёма топлива от текущего момента до финиша или пустого бака">
      ${projection(normal, "usual")}${projection(high, "high")}</svg></div>
    <div class="rl-flex"><span>Сейчас</span><span>Финиш · ${normal.laps} кр.</span></div></div>`;
}
function steps(inputs, r) {
  const k = Math.min(r.laps, r.delay);

  const lines = [
    `До ${k === r.laps ? "финиша" : "пита"} нужно ${k} кр. × ${fmt(r.burnL, 4)} л/кр. = ${amount(k * r.burnL, "л", 4)}.`,
    `В баке ${amount(inputs.fuelL, "л", 4)}. ${r.reach ? "Остаётся " + amount(r.arrivalL, "л", 4) + "." : "Не хватает " + amount(r.shortfallL, "л", 4) + ". Долив после этой точки не поможет."}`,
  ];
  if (r.reach && k < r.laps) {
    lines.push(
      `После пита нужно ${r.laps - k} кр. × ${fmt(r.burnL, 4)} л/кр. + ${amount(inputs.reserveL, "л", 4)} резерва = ${amount(r.neededL, "л", 4)}.`,
    );
    lines.push(
      `Цель минус остаток с учётом бака ${amount(inputs.tankL, "л", 4)}. Долив ${amount(r.fillL, "л", 4)}.`,
    );
    if (finite(r.finishL))
      lines.push(
        `На финише ${fmt(r.arrivalL, 4)} л + ${fmt(r.fillL, 4)} л − ${fmt((r.laps - k) * r.burnL, 4)} л = ${amount(r.finishL, "л", 4)}.`,
      );
    else lines.push(`С полным баком не доехать до финиша.`);
  }
  if (finite(r.totalS))
    lines.push(
      `Время ${r.laps} кр. × ${fmt(inputs.paceS, 3)} с/кр. + ${amount(r.costS, "с")} = ${amount(r.totalS, "с")}.`,
    );
  return `<ol>${lines.map((line) => `<li>${line}</li>`).join("")}</ol>`;
}

function plannerResults(v) {
  const inputs = Object.fromEntries(
    Object.keys(fields).map((k) => [k, numeric(fieldValue(v, k))]),
  );
  inputs.mode = v.mode;
  const plan = planRace(inputs);
  const required = Object.keys(fields).filter(
    (k) =>
      !(v.mode === "laps" ? ["paceS", "minutes"].includes(k) : k === "laps"),
  );
  const missing = required.filter((k) => !finite(inputs[k]));
  if (missing.length || plan.error) {
    return `<div class="rl-empty"><h3>Для прогноза нужны данные</h3>
      <p>${missing.length ? missing.map((k) => fields[k]).join(" · ") : esc(plan.error)}</p>
      <p>Проверим, хватит ли топлива до пита, сколько долить и с каким остатком можно финишировать при обычном и высоком расходе.</p></div>`;
  }
  const row = plan.scenarios[v.delay];
  return `<div class="rl-flex"><h3>Прогноз · ${plan.laps} кр.</h3><span class="tag">Один пит</span></div>
    ${v.mode === "time" ? `<p class="rl-caption">Оставшееся время делим на темп и округляем вверх. Пит не сокращает расчётное число кругов. Вариант +1 допускает дополнительный круг.</p>` : ""}
    <div class="rl-scenarios">${plan.scenarios
      .map(
        (s) => `
      <section><button data-race-delay="${s.delay}" aria-pressed="${s === row}">${delayNames[s.delay]}</button>
        <h4 class="rl-usual">Обычный расход</h4>${resultCell(s.normal)}
        <h4 class="rl-high">Высокий расход</h4>${resultCell(s.high)}
        ${s.extra ? `<h4>+1 круг · обычный</h4>${resultCell(s.extra)}<h4>+1 круг · высокий</h4>${resultCell(s.extraHigh)}` : ""}
      </section>`,
      )
      .join("")}</div>
    <p class="rl-caption">«Сейчас» означает въезд у текущей границы круга. Резерв нужен на финише. Потеря на пите фиксирована, темп постоянный. Различие времени заправки, трафик и позиции не моделируются.</p>
    <h3>Расчёт · ${delayNames[row.delay].toLowerCase()}</h3>
    ${forecast(inputs, row.normal, row.high)}
    <details class="rl-details" ${v.showSteps ? "open" : ""}><summary>По шагам · обычный расход</summary>${steps(inputs, row.normal)}</details>`;
}

function sessionHTML(v) {
  return `<section class="panel rl-history">
      ${overview(v)}<div data-race-timeline>${timeline(v)}</div>${pitEditor(v)}
    </section>
    ${v.model.laps.length ? `<div class="rl-pair"><section class="panel rl-compare">${comparison(v)}</section><section class="panel rl-laps">${lapTable(v)}</section></div>` : ""}`;
}

export function raceHTML(store) {
  const d = store.source.descriptor;
  const importButton = '<button data-action="import">Выбрать .duckdb</button>';
  if (d.mode !== "demo" && !d.id)
    return `<div class="page-title"><h1>Race Lab</h1>${importButton}</div><p>${esc(store.state.importStatus.message || "Откройте локальную запись для разбора стинтов.")}</p>`;
  const v = view(store);
  const context = [d.metadata?.track, d.metadata?.layout, d.metadata?.car]
    .filter(Boolean)
    .map(esc)
    .join(" · ");
  return `<div class="race-lab"><div class="page-title"><div><h1>Race Lab</h1><p>${context || "Стинты и пит-стратегия"}</p></div>
    <div class="row">${importButton}<button data-race-strategy class="primary">К пит-стратегии ↓</button></div></div>
    ${v.model.demo ? '<div class="demo-banner">DEMO · учебный заезд. Два стинта, пит и пропуск топлива. Все значения синтетические.</div>' : d.kind === "synthetic" ? '<div class="demo-banner">TEST · синтетическая запись. Значения не подтверждены на реальном заезде.</div>' : ""}
    <div data-race-session>${sessionHTML(v)}</div>
    <section class="panel rl-planner"><h2 tabindex="-1">Пит-стратегия</h2>
      <div class="rl-plan-grid"><div data-race-fields>${plannerInputs(v)}</div>
      <div data-race-results>${plannerResults(v)}</div></div>
    </section></div>`;
}

// No interpolation of recorded values. Reframe the drawing and move only the
// existing boundary marker. The readouts always use the selected lap numbers.
function animateTimeline(lab, from, to, previous) {
  if (
    !Element.prototype.animate ||
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.uiMotion !== "full"
  )
    return;
  const options = { duration: 280, easing: "cubic-bezier(.2,.7,.25,1)" };
  if (
    from.width &&
    to.width &&
    (from.width !== to.width || from.left !== to.left)
  ) {
    const shift = from.x(to.left);
    for (const trace of lab.querySelectorAll(".rl-trace")) {
      trace.animate(
        [
          {
            transform: `translateX(${shift}%) scaleX(${to.width / from.width})`,
          },
          { transform: "none" },
        ],
        options,
      );
    }
  }
  if (!previous) return;
  const line = lab.querySelector(".rl-line.is-active");
  const button = lab.querySelector('[data-race-pit][aria-pressed="true"]');
  if (line && button) {
    const shift = previous.line - line.getBoundingClientRect().left;
    line.animate(
      [{ transform: `translateX(${shift}px)` }, { transform: "none" }],
      options,
    );
    const dx = previous.button - button.getBoundingClientRect().left;
    button.animate([{ translate: dx + "px" }, { translate: "0px" }], options);
  }
}

export function mountRace(root, store, openLap) {
  const lab = root.querySelector(".race-lab");
  if (!lab) return;
  const owner = store.source;
  const v = view(store);
  const local = (selector) => lab.querySelector(selector);
  const session = local("[data-race-session]");
  const inputs = local("[data-race-fields]");
  const results = local("[data-race-results]");
  const controller = new AbortController();
  const on = (type, handler) =>
    lab.addEventListener(type, handler, { signal: controller.signal });
  const focus = (selector) => local(selector)?.focus({ preventScroll: true });
  const current = () =>
    owner === store.source && owner.descriptor.id === v.id && lab.isConnected;
  const table = () => local(".rl-table-scroll");
  // A long lap number can turn adjacent labels into overlapping buttons.
  // Reserve the selected stop first. All stops remain available by selector.
  function fitMarkers() {
    const labels = [...lab.querySelectorAll("[data-race-pit]")];
    for (const label of labels) label.hidden = false;
    const boxes = labels.map((label) => {
      const centre = label.offsetLeft,
        half = label.offsetWidth / 2;
      return { label, left: centre - half, right: centre + half };
    });
    const used = boxes.filter(
      (b) => b.label.getAttribute("aria-pressed") === "true",
    );
    for (const box of boxes) {
      if (used.includes(box)) continue;
      box.label.hidden = used.some(
        (b) => box.left < b.right + 6 && box.right > b.left - 6,
      );
      if (!box.label.hidden) used.push(box);
    }
  }
  const resize = new ResizeObserver(fitMarkers);
  resize.observe(lab);
  fitMarkers();
  function saveTable() {
    const area = table();
    if (area) v.tableScroll = area.scrollTop;
  }
  function restoreTable() {
    const area = table();
    if (area) area.scrollTop = v.tableScroll;
  }
  function plan(refreshInputs = false) {
    v.showSteps = local(".rl-details")?.open ?? v.showSteps;
    if (refreshInputs) inputs.innerHTML = plannerInputs(v);
    results.innerHTML = plannerResults(v);
  }
  function draw(refreshModel = false) {
    v.channels = local(".rl-channels")?.open;
    if (refreshModel) {
      v.model = raceModel(owner.descriptor, {
        excluded: v.excluded,
        pits: v.pits,
      });
      const n = v.model.stints.length;
      v.a = Math.max(1, Math.min(v.a, n));
      v.b = Math.max(1, Math.min(v.b, n));
      if (v.a === v.b && n > 1) v.b = v.a === 1 ? 2 : 1;
      plan(true);
    }
    session.innerHTML = sessionHTML(v);
    fitMarkers();
    restoreTable();
  }
  function pit(id, edit = false) {
    const old = domain(v);
    const oldLine = local(".rl-line.is-active");
    const oldButton = local('[data-race-pit][aria-pressed="true"]');
    const previous =
      oldLine && oldButton
        ? {
            line: oldLine.getBoundingClientRect().left,
            button: oldButton.getBoundingClientRect().left,
          }
        : null;
    const index = v.model.laps.findIndex((l) => l.id === id);
    if (edit) {
      const ids = v.model.pits
        .map((p) => p.after)
        .filter((k) => k !== v.activePit);
      if (id) ids.push(id);
      v.pits = ids;
    }
    v.activePit = id || null;
    // Keep both locations in view on a move, even for distant boundaries.
    v.zoom = id && !edit ? index + 1 : null;
    if (id) {
      v.start = Math.floor(index / pageSize) * pageSize;
      v.tableScroll = 0;
    }
    draw(edit);
    if (id) {
      const row = local(".rl-linked");
      if (row && table())
        table().scrollTop = Math.max(0, row.offsetTop - row.offsetHeight * 2);
    }
    animateTimeline(lab, old, domain(v), previous);
    focus(
      edit
        ? "[data-race-move]"
        : id
          ? '[data-race-pit][aria-pressed="true"]'
          : "[data-race-jump]",
    );
  }

  on("input", (e) => {
    const key = e.target.dataset.raceInput;
    if (!Object.hasOwn(fields, key)) return;
    v.manual[key] = e.target.value;
    local(`[data-race-source="${key}"]`).textContent = sourceHint(v, key);
    plan();
  });
  on("change", (e) => {
    const el = e.target;
    if (el.matches('[data-race-input="mode"]')) {
      v.mode = el.value;
      plan(true);
      focus('[data-race-input="mode"]');
    } else if (el.matches("[data-race-include]")) {
      const id = el.dataset.raceInclude;
      if (el.checked) v.excluded.delete(id);
      else v.excluded.add(id);
      saveTable();
      draw(true);
      focus(`[data-race-include="${CSS.escape(id)}"]`);
    } else if (el.matches("[data-race-stint]")) {
      const role = el.dataset.raceStint;
      const other = role === "a" ? "b" : "a";
      const choice = Number(el.value);
      if (v[other] === choice) v[other] = v[role];
      v[role] = choice;
      local(".rl-compare").innerHTML = comparison(v);
      focus(`[data-race-stint="${role}"]`);
    } else if (el.matches("[data-race-jump]")) {
      pit(el.value);
    } else if (el.matches("[data-race-move]") && el.value) {
      pit(el.value, true);
    }
  });
  on("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || !current()) return;
    if (btn.matches("[data-race-lap]")) {
      v.returnLap = btn.dataset.raceLap;
      openLap(v.returnLap);
    } else if (btn.matches("[data-race-delay]")) {
      v.delay = Number(btn.dataset.raceDelay);
      plan();
      focus(`[data-race-delay="${v.delay}"]`);
    } else if (btn.matches("[data-race-strategy]")) {
      const heading = local(".rl-planner h2");
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start" });
    } else if (btn.matches("[data-race-clear]")) {
      v.manual = {};
      plan(true);
      focus("[data-race-clear]");
    } else if (btn.matches("[data-race-page]")) {
      const direction = Number(btn.dataset.racePage);
      v.start += pageSize * direction;
      v.tableScroll = 0;
      local(".rl-laps").innerHTML = lapTable(v);
      focus(`[data-race-page="${direction}"]:enabled,[data-race-lap]`);
    } else if (btn.matches("[data-race-pit]")) {
      pit(btn.dataset.racePit);
    } else if (btn.matches("[data-race-new]")) {
      pit(null);
      focus("[data-race-move]");
    } else if (btn.matches("[data-race-delete]")) {
      pit(null, true);
    } else if (btn.matches("[data-race-restore]")) {
      v.pits = undefined;
      v.activePit = null;
      v.zoom = null;
      draw(true);
      focus("[data-race-move]");
    } else if (btn.matches("[data-race-reset-zoom]")) {
      const old = domain(v);
      v.zoom = null;
      saveTable();
      draw();
      animateTimeline(lab, old, domain(v));
      focus('[data-race-pit][aria-pressed="true"]');
    }
  });

  // App navigation resets the document to the top after mounting.
  const frame = requestAnimationFrame(() => {
    if (!current()) return;
    restoreTable();
    if (v.scroll) window.scrollTo({ top: v.scroll, behavior: "instant" });
    if (v.returnLap) {
      focus(`[data-race-lap="${CSS.escape(v.returnLap)}"]`);
      v.returnLap = null;
    }
  });
  return () => {
    resize.disconnect();
    cancelAnimationFrame(frame);
    controller.abort();
    v.scroll = window.scrollY;
    v.channels = local(".rl-channels")?.open;
    v.showSteps = local(".rl-details")?.open ?? v.showSteps;
    saveTable();
  };
}
