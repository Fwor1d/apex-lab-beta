import {sectionClock} from "./core/section-replay.js";
import { coachFor } from "./data/lap-coach.js";
import { coachHTML } from "./lap-coach.js";
import { cornerReview, enclosingEpisode } from "./data/corner-review.js";
import { cornerDifference, cornerTimeline, cornerParts } from "./corner-review.js";
import { heatmapHTML, mountTimeHeatmap } from "./time-heatmap.js";
import { lossReview } from "./data/measured-events.js";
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

function lossListHTML({ episodes, losses, timed }, synthetic) {
  const origin = synthetic ? "TEST · Синтетические данные" : "По измерениям";
  const coverage = episodes.length
    ? `<span class="loss-coverage">Участки с данными о времени · ${timed} из ${episodes.length}</span>`
    : "";
  if (!losses.length) {
    const message = timed
      ? "На проверенных участках B не проигрывает A."
      : "Недостаточно данных для сравнения участков A/B.";
    const hint = !episodes.length
      ? "Нет однозначно сопоставленных участков. Выберите интервал на графике."
      : !timed
        ? "Для сравнения нужно непрерывное время A и B в общих границах."
        : "";
    return `<p>${message} ${hint}</p>${coverage}`;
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
  return `<p>${origin} · Потери B относительно A</p>
    <ol>${buttons}</ol>${coverage}`;
}

// A ranked selection is the same command in Overview, Pit Wall and Map.
// Camera fitting is deferred until both paths and a viewport are available.
function selectLoss(store, episode, rank) {
  const { startM, endM } = episode;
  if (!store.seekDistance(endM)) return false;
  const state = store.state;
  const review = state.nativeReview;
  state.playing = false;
  review.cardOpen = true;
  review.lastRank = rank;
  review.selection = { startM, endM, ranked: true };
  review.fitPending = true;
  store.setAnalysisRange(startM, endM);
  return true;
}

function focusCard(panel) {
  panel.querySelector("summary").focus({ preventScroll: true });
  panel.scrollIntoView({ block: "start" });
}

export function bindOverviewLosses(root, store, render) {
  const list = root.querySelector(".overview-losses .loss-list");
  if (!list) return;
  const analysis = store.source.analysis;
  const review = lossReview(analysis);
  list.innerHTML = lossListHTML(
    review,
    store.source.descriptor.kind === "synthetic",
  );
  const coach = root.querySelector("[data-coach]");
  if (coach) {
    const source = store.source;
    const current = () => coach.isConnected && store.source === source && source.analysis === analysis;
    coachFor(source).then(rows => {
      if (!current()) return;
      coach.innerHTML = coachHTML(rows, true);
      coach.querySelectorAll("[data-priority]").forEach((button, index) => {
        button.onclick = () => {
          if (!current()) return;
          const {rank, channel} = rows[index];
          if (!selectLoss(store, review.losses[rank], rank)) return;
          const state = store.state;
          state.channel = channel;
          state.signals = [channel, ...state.signals.filter(k=>k!==channel)];
          state.series.a = state.series.b = true;
          state.mode = "map";
          state.pairOpen = false;
          render();
          const map = root.querySelector("#native-map-host");
          map?.querySelector("#native-scene")?.focus({preventScroll:true});
          map?.scrollIntoView({block:"start"});
        };
      });
    });
  }
  const saved = store.state.nativeReview.selection;
  for (const button of list.querySelectorAll("[data-loss-index]")) {
    const episode = review.episodes[Number(button.dataset.lossIndex)];
    if (
      saved?.ranked &&
      saved.startM === episode.startM &&
      saved.endM === episode.endM
    )
      button.setAttribute("aria-current", "true");
    button.setAttribute(
      "aria-label",
      button.textContent.trim().replace(/\s+/g, " ") + " · Открыть в Pit Wall",
    );
    button.onclick = () => {
      if (store.source.analysis !== analysis) return;
      if (!selectLoss(store, episode, review.losses.indexOf(episode))) return;
      store.state.nativeReview.listOpen = true;
      store.state.mode = "pitwall";
      render();
      focusCard(root.querySelector(".pitwall-review .native-events"));
    };
  }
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

export function sectionReviewHTML() {
  return `${heatmapHTML()}
    <details class="native-losses"><summary>Где потеряно время</summary><div class="loss-list"></div></details>
    <details class="native-events"><summary>Сравнение участка · A/B</summary><div class="event-comparison"></div></details>`;
}

// Pit Wall owns no camera or trajectory. Keep its listeners scoped to this view.
export function mountPitWallReview(root, store) {
  const host = root.querySelector(".pitwall-review");
  if (!host) return null;
  const controller = new AbortController();
  const listen = (element, type, handler, options) =>
    element?.addEventListener(type, handler, {
      ...options,
      signal: controller.signal,
    });
  const analysis = store.source.analysis;
  const { update } = mountEventPanel(host, store, listen);
  const unsubscribe = store.subscribeView(() => {
    if (store.source.analysis === analysis && !controller.signal.aborted)
      update(0);
  });
  return {
    destroy() {
      controller.abort();
      unsubscribe();
    },
  };
}

export function mountEventPanel(host, store, listen, map = null) {
  const panel = host.querySelector(".native-events");
  if (!panel) return null;
  const source = store.source,
    analysis = source.analysis,
    state = store.state;
  const synthetic = source.descriptor.kind === "synthetic";
  const body = panel.querySelector(".event-comparison");
  const review = state.nativeReview;
  const workspace = host.closest(".real-analysis");
  const graphLink = workspace.querySelector("[data-compare-range]");
  const losses = host.querySelector(".native-losses");
  const list = losses.querySelector(".loss-list");
  let episodes, ranked;
  const getEpisodes = () => (episodes ??= lossReview(analysis).episodes);
  const marker = map && host.querySelector("#native-event-point");
  let choices,
    reviewing = false,
    index = 0,
    selected = null,
    visibility,
    corner,
    parentEpisode,
    timelineCursor,
    activePart,
    section;
  const clear = () => {
    selected = null;
    if (marker) marker.style.display = "none";
  };
  function pointDistance(role, key) {
    if (key === "exitM")
      return section[role].exitMps === null ? null : section.endM;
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
    if(state.replay && (state.replay.startM!==pair.startM || state.replay.endM!==pair.endM)) store.stopReplay();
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
    corner = cornerReview(analysis, pair, section);
    parentEpisode = !corner && enclosingEpisode(getEpisodes(), pair.startM, pair.endM);
    const parentAvailable = parentEpisode && source.timeAt(state.b, parentEpisode.endM) !== null;
    const canShow =
      map &&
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
      const enabled = state.series[role] && source.timeAt(state.b, d) !== null;
      const minimum = key === "minSpeedAtM";
      const value = minimum
        ? speed(metrics.minSpeedMps)
        : key === "exitM"
          ? speed(metrics.exitMps)
          : distance(d);
      const diff = role === "b" ? cornerDifference(corner, key) : "";
      return `<td><button class="identity-${role}" data-point="${key}" data-role="${role}" aria-label="${label}, ${role.toUpperCase()}, ${value}${minimum ? ", " + distance(d) : ""}${diff ? ", B минус A " + diff : ""}" ${enabled ? "" : "disabled"}>${value}${minimum ? `<small>${distance(d)}</small>` : ""}${diff ? `<small class="corner-diff">Δ ${diff}</small>` : ""}</button></td>`;
    }
    const row = ([key, label]) =>
      `<tr><th scope="row">${label}</th>${roles.map((role) => cell(role, key, label)).join("")}</tr>`;
    body.innerHTML = `
      ${lossNavigation(currentRank(), ranked?.length ?? 0, review.lastRank)}
      <label class="field"><span>${synthetic ? "TEST · синтетические данные" : "REAL · по измерениям"} · Участок</span>
      <select class="event-zone">${choices.map((p, i) => `<option value="${i}" ${i === index ? "selected" : ""}>${p.a ? "" : "График · "}${distance(p.startM)} – ${distance(p.endM)}${p.a ? " · " + sectionTimeLabel(p.changeS) : ""}</option>`).join("")}</select></label>
      ${observation(section)}
      ${corner ? cornerTimeline(pair, section) : ""}
      ${corner ? '<p class="corner-note">Δ в столбце B показывает разницу с A. Плюс в метрах означает, что событие у B произошло дальше по трассе.</p>' : ""}
      ${parentAvailable ? `<button type="button" data-enclosing-episode>Разобрать весь участок · ${distance(parentEpisode.startM)} – ${distance(parentEpisode.endM)}</button>` : ""}
      <table><thead><tr><th>Показатель</th><th class="identity-a">A</th><th class="identity-b">B</th></tr></thead>
      <tbody>
        ${row(["minSpeedAtM", "Мин. скорость"])}
        ${row(["accelerationM", "Начало разгона"])}
        <tr><th scope="row">На выходе<small>${distance(section.endM)}</small></th>${roles.map((role) => cell(role, "exitM", "Скорость на выходе")).join("")}</tr>
      </tbody></table>
      <div class="replay-actions">
        ${sectionClock(analysis,section.startM,section.endM)
          ? `<button type="button" class="primary" data-replay-section data-start="${section.startM}" data-end="${section.endM}">Повторить поворот</button>`
          : '<span>Повтор недоступен. Нет непрерывного времени обоих кругов.</span>'}
        <button type="button" data-train-section>Повторить на педалях</button>
      </div>
      <div class="section-actions">
        ${canShow ? '<button type="button" class="show-section">Показать на карте</button>' : ""}
        <button type="button" class="show-charts">К графикам</button>
        <a href="#reports" class="section-report-link">Сохранить разбор</a>
      </div>
      <p>${canShow ? "При переходе на карту курсор встанет на выходе." : "Выберите значение в таблице, чтобы перейти к нему на графике."}</p>
      ${pair.a ? `<details class="section-pedals" ${review.pedalsOpen ? "open" : ""}><summary>Точки торможения и газа</summary><table><thead><tr><th>Педали</th><th class="identity-a">A</th><th class="identity-b">B</th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table></details>` : ""}
      ${corner ? cornerParts(corner, sectionTimeLabel, state.series.b) : ""}
      <p>Разгон определяем по росту скорости после минимума на ${speed(RISE_POLICY.gainMps)} и более за период от ${format(RISE_POLICY.durationS, 2)} с. Момент нажатия газа измеряется отдельно.</p>`;
    activePart = null;
    if (corner && review.deltaPart && section.startM === state.range[0] && section.endM === state.range[1]) {
      const current = corner.parts.findIndex(p =>
        p.startM === review.deltaPart.startM && p.endM === review.deltaPart.endM);
      activePart = body.querySelector(`[data-corner-part="${current}"]`);
      activePart?.setAttribute("aria-current", "true");
    }
    timelineCursor = body.querySelector(".corner-cursor");
    updateTimeline();
  }
  function updateTimeline() {
    if (!timelineCursor) return;
    const d = state.cursorM;
    const { startM, endM } = section;
    const hidden = !Number.isFinite(d) || d < startM || d > endM;
    if (timelineCursor.hidden !== hidden) timelineCursor.hidden = hidden;
    if (!timelineCursor.hidden)
      timelineCursor.style.left = `${100 * (d - startM) / (endM - startM)}%`;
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
    const result = lossReview(analysis);
    episodes = result.episodes;
    ranked = result.losses;
    list.innerHTML = lossListHTML(result, synthetic);
    if (choices) markCurrentLoss();
  }
  listen(losses, "toggle", () => {
    review.listOpen = losses.open;
    if (losses.open) prepareList();
  });
  listen(workspace.querySelector("[data-open-losses]"), "click", () => {
    prepareList();
    review.listOpen = true;
    losses.open = true;
    losses.querySelector("summary").focus({ preventScroll: true });
    losses.scrollIntoView({ block: "start" });
  });
  function chartRange(distanceM) {
    const { startM, endM } = section;
    state.playing = false;
    store.setAnalysisRange(startM, endM);
    if (Number.isFinite(distanceM)) store.seekDistance(distanceM);
    else if (
      state.cursorM === null ||
      state.cursorM < startM ||
      state.cursorM > endM
    )
      store.seekDistance(endM);
  }
  function focusCharts(channel) {
    if (channel) {
      graphLink.dispatchEvent(
        new CustomEvent("focus-signal", { detail: channel }),
      );
      return;
    }
    graphLink.focus({ preventScroll: true });
    graphLink.closest(".graph-section").scrollIntoView({ block: "start" });
  }
  function openRangeCard() {
    const [startM, endM] = state.range;
    const saved = review.selection;
    const same = saved?.startM === startM && saved?.endM === endM;
    selectBounds(startM, endM, same && saved.ranked);
    clear();
    review.cardOpen = true;
    panel.open = true;
    draw();
    focusCard(panel);
  }
  listen(graphLink, "click", openRangeCard);
  const heat = mountTimeHeatmap(host, store, listen, sectionTimeLabel, openRangeCard);
  function openLoss(episode, step) {
    if (!selectLoss(store, episode, ranked.indexOf(episode))) return;
    prepareChoices();
    index = choices.indexOf(episode);
    reviewing = true;
    clear();
    panel.open = true;
    draw();
    if (!step) return focusCard(panel);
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
    store.stopReplay();
    reviewing = false;
    review.fitPending = false;
    index = e.target.selectedIndex;
    clear();
    draw();
    body.querySelector(".event-zone").focus({ preventScroll: true });
  });
  listen(body, "click", (e) => {
    if (e.target.closest("[data-enclosing-episode]") && parentEpisode) {
      const { startM, endM } = parentEpisode;
      if (!store.seekDistance(endM)) return;
      state.playing = false;
      review.fitPending = false;
      store.setAnalysisRange(startM, endM);
      openRangeCard();
      return;
    }
    const split = e.target.closest("[data-corner-part]");
    if (split) {
      const part = corner?.parts[Number(split.dataset.cornerPart)];
      if (!part || !state.series.b || source.timeAt(state.b, part.endM) === null) return;
      clear();
      chartRange(part.endM);
      review.deltaPart = { startM: part.startM, endM: part.endM, changeS: part.changeS };
      activePart?.removeAttribute("aria-current");
      activePart = split;
      activePart.setAttribute("aria-current", "true");
      focusCharts("delta");
      return;
    }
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
      chartRange();
      focusCharts();
      return;
    }
    if (map && e.target.closest(".show-section")) {
      clear();
      map.showSection(section);
      return;
    }
    const button = e.target.closest("button[data-point]");
    if (!button || button.disabled || !choices) return;
    const { role, point: key } = button.dataset;
    const d = pointDistance(role, key);
    if (!Number.isFinite(d)) return;
    if (!state.series[role] || source.timeAt(state.b, d) === null) return;
    const p = map && source.positionAt(state[role], d);
    if (!p) {
      clear();
      chartRange(d);
      const channel =
        key === "startM" || key === "endM"
          ? "brake"
          : key === "fullThrottleM" || key === "sustainedThrottleM"
            ? "throttle"
            : "speed";
      focusCharts(channel);
      return;
    }
    state.playing = false;
    selected = { role, d };
    marker.setAttribute("class", "native-" + role);
    marker.setAttribute("cx", p.x);
    marker.setAttribute("cy", -p.y);
    map.focusEvent(p, d);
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

  function update(unit) {
    heat.update();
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
    updateTimeline();
    if (!selected) return;
    if (!state.series[selected.role] || state.cursorM !== selected.d)
      return clear();
    marker.style.display = "";
    marker.setAttribute("r", 14 * unit);
  }
  return { update, selectHeat: heat.select };
}
