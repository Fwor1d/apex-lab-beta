import { measuredEvents, topLosses } from "./data/measured-events.js";
import { compareSection, RISE_POLICY } from "./data/section-comparison.js";

const rows = [
  ["startM", "Начало торможения"],
  ["endM", "Отпускание тормоза"],
  ["sustainedThrottleM", "Подача газа"],
  ["fullThrottleM", "Полный газ"],
];
const format = (n, digits = 1) =>
  n.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const missing = "Недостаточно данных";
const distance = (n) => format(n) + " м";
const speed = (n) => format(n * 3.6) + " км/ч";
const roles = ["a", "b"];

export function sectionTimeLabel(changeS) {
  return !Number.isFinite(changeS)
    ? missing
    : Math.abs(changeS) < 0.0005
      ? "Разница менее 0,001 с"
      : `B ${changeS > 0 ? "теряет" : "выигрывает"} ${format(Math.abs(changeS), 3)} с`;
}

function observation({ changeS, exitDifferenceMps }) {
  const time = sectionTimeLabel(changeS);
  const difference = exitDifferenceMps;
  const exit =
    difference === null
      ? "Скорость на выходе · " + missing
      : Math.abs(difference * 3.6) < 0.05
        ? "На выходе разница менее 0,1 км/ч"
        : `На выходе B был на ${speed(Math.abs(difference))} ${difference > 0 ? "быстрее" : "медленнее"} A`;
  return `<div class="section-result" role="status"><span>Время на участке</span><strong>${time}</strong><p>${exit}</p></div>`;
}

function lossListHTML(episodes, losses, synthetic) {
  if (!losses.length) {
    const hasTiming = episodes.some((e) => Number.isFinite(e.changeS));
    return `<p>${hasTiming ? "На проверенных участках B не проигрывает A." : "Недостаточно данных для сравнения участков A/B."}</p>`;
  }
  const buttons = losses
    .map((episode) => {
      const { startM, endM, changeS } = episode;
      const duration =
        changeS < 0.0005 ? "&lt; 0,001 с" : `+${format(changeS, 3)} с`;
      const width = (100 * changeS) / losses[0].changeS;
      return `<li><button type="button" data-loss-index="${episodes.indexOf(episode)}">
      <span class="loss-name">Участок ${format(startM)}–${distance(endM)}</span>
      <strong>${duration}</strong>
      <span class="loss-track" aria-hidden="true"><span style="width:${width}%"></span></span>
    </button></li>`;
    })
    .join("");
  return `<p>${synthetic ? "TEST · Синтетические данные" : "По измерениям"} · Потери B относительно A</p>
    <ol>${buttons}</ol>`;
}

function lossNavigation(rank, count, lastRank) {
  if (rank < 0) {
    if (!Number.isInteger(lastRank) || lastRank < 0 || lastRank >= count)
      return "";
    return `<div class="loss-navigation"><button type="button" data-resume-loss>Вернуться к потере · ${lastRank + 1} из ${count}</button></div>`;
  }
  return `<div role="group" class="loss-navigation" aria-label="Просмотр потерь">
    ${count > 1 ? `<button type="button" data-loss-step="-1" aria-label="Предыдущая потеря" ${rank === 0 ? "disabled" : ""}>←</button>` : ""}
    <button type="button" data-back-to-losses>К списку · ${rank + 1} из ${count}</button>
    ${count > 1 ? `<button type="button" data-loss-step="1" aria-label="Следующая потеря" ${rank === count - 1 ? "disabled" : ""}>→</button>` : ""}
  </div>`;
}

export function mountEventPanel(host, store, listen, focusEvent, showSection) {
  const panel = host.querySelector(".native-events");
  if (!panel) return null;
  const source = store.source,
    analysis = source.analysis,
    state = store.state;
  const synthetic = source.descriptor.kind === "synthetic";
  const body = panel.querySelector(".event-comparison");
  const review = state.nativeReview;
  const graphLink = host
    .closest(".real-native-grid")
    ?.querySelector("[data-compare-range]");
  const losses = host.querySelector(".native-losses");
  const list = losses.querySelector(".loss-list");
  let episodes, ranked;
  const getEpisodes = () => (episodes ??= measuredEvents(analysis));
  const marker = host.querySelector("#native-event-point");
  let choices,
    reviewing = false,
    index = 0,
    selected = null,
    visibility,
    section;
  const clear = () => {
    selected = null;
    marker.style.display = "none";
  };
  function pointDistance(role, key) {
    // A missing shared-window metric must not fall back to a lap-specific window.
    return Object.hasOwn(section[role], key)
      ? section[role][key]
      : choices[index][role]?.[key];
  }
  function markCurrentLoss() {
    for (const button of list.querySelectorAll("[data-loss-index]"))
      button.setAttribute(
        "aria-current",
        String(index === Number(button.dataset.lossIndex)),
      );
  }
  function currentRank() {
    return reviewing ? ranked.indexOf(choices[index]) : -1;
  }
  function draw() {
    visibility = roles.map((role) => state.series[role]);
    markCurrentLoss();
    const pair = choices[index];
    const previous = review.selection;
    if (
      previous?.startM !== pair.startM ||
      previous?.endM !== pair.endM ||
      previous?.ranked !== reviewing
    )
      review.selection = {
        startM: pair.startM,
        endM: pair.endM,
        ranked: reviewing,
      };
    section = compareSection(analysis, pair.startM, pair.endM);
    const canShow =
      roles.some((role) => state.series[role]) &&
      roles.every(
        (role) =>
          !state.series[role] || source.positionAt(state[role], section.endM),
      ) &&
      source.timeAt(state.b, section.endM) !== null;
    function cell(role, key, label) {
      const metrics = section[role];
      const d = pointDistance(role, key);
      if (!Number.isFinite(d))
        return `<td class="section-missing">${missing}</td>`;
      const enabled =
        state.series[role] &&
        source.positionAt(state[role], d) &&
        source.timeAt(state.b, d) !== null;
      const minimum = key === "minSpeedAtM";
      const value = minimum ? speed(metrics.minSpeedMps) : distance(d);
      return `<td><button class="identity-${role}" data-point="${key}" data-role="${role}" aria-label="${label}, ${role.toUpperCase()}, ${value}${minimum ? ", " + distance(d) : ""}" ${enabled ? "" : "disabled"}>${value}${minimum ? `<small>${distance(d)}</small>` : ""}</button></td>`;
    }
    const row = ([key, label]) =>
      `<tr><th scope="row">${label}</th>${roles.map((role) => cell(role, key, label)).join("")}</tr>`;
    body.innerHTML = `
      ${lossNavigation(currentRank(), ranked?.length ?? 0, review.lastRank)}
      <label class="field"><span>${synthetic ? "TEST · синтетические данные" : "REAL · по измерениям"} · Участок</span>
      <select class="event-zone">${choices.map((p, i) => `<option value="${i}" ${i === index ? "selected" : ""}>${p.a ? "" : "График · "}${distance(p.startM)} – ${distance(p.endM)}</option>`).join("")}</select></label>
      ${observation(section)}
      <table><thead><tr><th>Показатель</th><th class="identity-a">A</th><th class="identity-b">B</th></tr></thead>
      <tbody>
        ${row(["minSpeedAtM", "Мин. скорость"])}
        ${row(["accelerationM", "Начало разгона"])}
        <tr><th scope="row">На выходе<small>${distance(section.endM)}</small></th>${roles.map((role) => `<td class="identity-${role}">${section[role].exitMps === null ? missing : speed(section[role].exitMps)}</td>`).join("")}</tr>
      </tbody></table>
      <div class="section-actions">
        <button type="button" class="show-section" ${canShow ? "" : "disabled"}>Показать на карте</button>
        ${graphLink ? '<button type="button" class="show-charts">К графикам</button>' : ""}
      </div>
      <p>${canShow ? "При переходе на карту курсор встанет на выходе." : "Позиция на выходе недоступна. Участок можно открыть на графиках."}</p>
      ${pair.a ? `<details class="section-pedals" ${review.pedalsOpen ? "open" : ""}><summary>Точки торможения и газа</summary><table><thead><tr><th>Педали</th><th class="identity-a">A</th><th class="identity-b">B</th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table></details>` : ""}
      <p>Разгон определяем по росту скорости после минимума на ${speed(RISE_POLICY.gainMps)} и более за период от ${format(RISE_POLICY.durationS, 2)} с. Момент нажатия газа измеряется отдельно.</p>`;
  }
  function selectBounds(startM, endM, useRanking = false) {
    choices = [...getEpisodes()];
    index = choices.findIndex((p) => p.startM === startM && p.endM === endM);
    if (index < 0) {
      choices.push({ startM, endM });
      index = choices.length - 1;
    }
    if (useRanking) prepareList();
    reviewing = useRanking && ranked.includes(choices[index]);
  }
  function prepareChoices() {
    if (choices) return;
    if (review.selection) {
      const { startM, endM, ranked: useRanking } = review.selection;
      selectBounds(startM, endM, useRanking);
    } else if (
      getEpisodes().length &&
      state.range.every((d, i) => d === analysis.summary.bounds[i])
    ) {
      choices = [...episodes];
      index = 0;
    } else selectBounds(...state.range);
  }
  function prepareList() {
    if (list.childElementCount) return;
    ranked = topLosses(getEpisodes());
    list.innerHTML = lossListHTML(episodes, ranked, synthetic);
    if (choices) markCurrentLoss();
  }
  listen(losses, "toggle", () => {
    review.listOpen = losses.open;
    if (losses.open) prepareList();
  });
  function focusCard() {
    panel.querySelector("summary").focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }
  listen(graphLink, "click", () => {
    const [startM, endM] = state.range;
    const saved = review.selection;
    const same = saved?.startM === startM && saved?.endM === endM;
    selectBounds(startM, endM, same && saved.ranked);
    clear();
    review.cardOpen = true;
    panel.open = true;
    draw();
    focusCard();
  });
  function openLoss(episode, step) {
    prepareChoices();
    index = choices.indexOf(episode);
    reviewing = true;
    review.lastRank = ranked.indexOf(episode);
    clear();
    review.cardOpen = true;
    panel.open = true;
    draw();
    showSection(section, { focusMap: false });
    if (!step) return focusCard();
    const target =
      body.querySelector(`[data-loss-step="${step}"]:enabled`) ??
      body.querySelector("[data-back-to-losses]");
    target.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }
  listen(list, "click", (event) => {
    const button = event.target.closest("button[data-loss-index]");
    if (button) openLoss(episodes[Number(button.dataset.lossIndex)]);
  });
  listen(
    body,
    "toggle",
    (event) => {
      if (
        event.target.matches(".section-pedals") &&
        body.contains(event.target)
      )
        review.pedalsOpen = event.target.open;
    },
    { capture: true },
  );
  listen(panel, "toggle", () => {
    review.cardOpen = panel.open;
    if (!panel.open) {
      clear();
      body.replaceChildren();
      return;
    }
    prepareChoices();
    if (body.childElementCount) return;
    draw();
    // Opening the last visible summary can put the entire selector below the fold.
    if (
      body.querySelector(".event-zone").getBoundingClientRect().bottom >
      innerHeight
    )
      panel.scrollIntoView({ block: "start" });
  });
  listen(body, "change", (e) => {
    if (!e.target.matches(".event-zone")) return;
    reviewing = false;
    index = e.target.selectedIndex;
    clear();
    draw();
    body.querySelector(".event-zone").focus({ preventScroll: true });
  });
  listen(body, "click", (e) => {
    if (e.target.closest("[data-resume-loss]")) {
      const previous = ranked[review.lastRank];
      if (previous) openLoss(previous);
      return;
    }
    if (e.target.closest("[data-back-to-losses]")) {
      losses.open = true;
      const row = list.querySelector('[aria-current="true"]');
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "center" });
      return;
    }
    const step = Number(e.target.closest("[data-loss-step]")?.dataset.lossStep);
    if (step) {
      const next = ranked[currentRank() + step];
      if (next) openLoss(next, step);
      return;
    }
    if (e.target.closest(".show-charts")) {
      const { startM, endM } = section;
      state.playing = false;
      store.setAnalysisRange(startM, endM);
      if (
        state.cursorM === null ||
        state.cursorM < startM ||
        state.cursorM > endM
      )
        store.seekDistance(endM);
      graphLink.focus({ preventScroll: true });
      graphLink.closest(".graph-section").scrollIntoView({ block: "start" });
      return;
    }
    if (e.target.closest(".show-section")) {
      clear();
      showSection(section);
      return;
    }
    const button = e.target.closest("button[data-point]");
    if (!button || button.disabled || !choices) return;
    const { role, point: key } = button.dataset;
    const d = pointDistance(role, key);
    if (!Number.isFinite(d)) return;
    const p = source.positionAt(state[role], d);
    if (!p || !state.series[role] || source.timeAt(state.b, d) === null) return;
    state.playing = false;
    selected = { role, d };
    marker.setAttribute("class", "native-" + role);
    marker.setAttribute("cx", p.x);
    marker.setAttribute("cy", -p.y);
    focusEvent(p, d);
  });
  // Rebuild local choices from the active pair. Restoration must never seek,
  // change the range, move the camera, or steal focus from a chart control.
  if (review.listOpen || Number.isInteger(review.lastRank)) prepareList();
  if (review.selection || review.cardOpen) prepareChoices();
  if (review.listOpen) losses.open = true;
  if (review.cardOpen) {
    panel.open = true;
    draw();
  } else if (choices) markCurrentLoss();

  return (unit) => {
    const saved = review.selection;
    if (
      saved &&
      choices &&
      (saved.startM !== choices[index].startM ||
        saved.endM !== choices[index].endM)
    ) {
      clear();
      selectBounds(saved.startM, saved.endM, saved.ranked);
      if (panel.open) draw();
      else markCurrentLoss();
    }
    if (!panel.open || !section || !body.childElementCount) return;
    if (visibility[0] !== state.series.a || visibility[1] !== state.series.b)
      draw();
    if (!selected) return;
    if (!state.series[selected.role] || state.cursorM !== selected.d)
      return clear();
    marker.style.display = "";
    marker.setAttribute("r", 14 * unit);
  };
}
