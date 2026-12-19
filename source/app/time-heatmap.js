import { heatPaths, timeHeatmap } from "./data/time-heatmap.js";

const colours = {
  loss: ["#924944", "#c15a54", "#e36a62", "#ff8780"],
  gain: ["#246b5d", "#238d75", "#2bb292", "#55e1b5"],
};
function colour(value, peak) {
  if (value === null) return null;
  if (Math.abs(value) < 0.0005) return "#78858a";
  const scale = colours[value > 0 ? "loss" : "gain"];
  return scale[Math.ceil((Math.abs(value) / peak) * scale.length) - 1];
}

export function heatmapHTML() {
  return `<details class="time-heat">
    <summary>Тепловая карта · B − A</summary>
    <div class="heat-content"></div>
  </details>`;
}

const metres = (value) =>
  value.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
const svg = (tag) =>
  document.createElementNS("http://www.w3.org/2000/svg", tag);

export function mountTimeHeatmap(host, store, listen, label, openCard) {
  const panel = host.querySelector(".time-heat");
  const content = panel.querySelector(".heat-content");
  const scene = host.querySelector("#native-scene");
  const layer = host.querySelector("#native-heat");
  const { source, state } = store;
  const { analysis } = source;
  const review = state.nativeReview;
  const groups = [];
  let heat, slider, previous, next, readout, compare, resume;
  let active,
    preview = -1,
    previewRange,
    lastVisibility;
  const fresh = () => source === store.source && source.analysis === analysis;

  function prepare() {
    heat = timeHeatmap(analysis);
    const { bins, peak, timed } = heat;
    if (!timed) {
      content.textContent = "Недостаточно данных для сравнения времени A/B.";
      return;
    }
    const palette = bins.map(({ changeS }) => colour(changeS, peak));
    if (layer && source.trajectory?.summary.pairAvailable) {
      for (const role of ["a", "b"]) {
        const group = svg("g"),
          nodes = [];
        const paths = heatPaths(heat, source.trajectory.paths[role]);
        paths.forEach((d, i) => {
          if (!d) return;
          const path = svg("path");
          path.setAttribute("d", d);
          path.setAttribute("stroke", palette[i]);
          path.dataset.heatIndex = String(i);
          nodes[i] = path;
          group.append(path);
        });
        if (group.childElementCount) {
          groups.push({ role, group, nodes });
          layer.append(group);
        }
      }
    }
    const [start, end] = analysis.summary.bounds;
    const origin =
      source.descriptor.kind === "synthetic"
        ? "TEST · синтетические данные"
        : "REAL · по измерениям";
    content.innerHTML = `
      <div class="heat-key">
        <span class="heat-gain">B быстрее</span><span class="heat-even">≈ 0 с</span>
        <span class="heat-loss">B медленнее</span>
        ${timed < bins.length ? '<span class="heat-gap">Нет данных</span>' : ""}
      </div>
      <div class="heat-track">
        <div class="heat-bands" aria-hidden="true">${palette.map((c) => (c ? `<i style="background:${c}"></i>` : '<i class="heat-gap"></i>')).join("")}</div>
        <input type="range" min="0" max="${bins.length - 1}" step="1" aria-label="Участок тепловой карты">
      </div>
      <div class="heat-axis"><span>${metres(start)} м</span><span>Данные для ${timed} из ${bins.length}</span><span>${metres(end)} м</span></div>
      <div class="heat-picker">
        <button type="button" aria-label="Предыдущий отрезок">←</button>
        <div class="heat-value"><span></span><strong></strong></div>
        <button type="button" aria-label="Следующий отрезок">→</button>
      </div>
      <div class="heat-actions">
        <button type="button" class="heat-compare">Сравнить участок</button>
        <button type="button" class="heat-resume">К курсору</button>
      </div>
      <p>${origin} · Шаг ${metres((end - start) / bins.length)} м. Чем ярче цвет, тем больше разница на отрезке. Серый — менее 0,001 с.</p>
      ${scene ? `<p>${groups.length ? "Нажмите на цветной участок трассы для просмотра." : "Без совместимых путей доступна только шкала дистанции."}</p>` : ""}`;
    slider = content.querySelector("input");
    [previous, next, compare, resume] = content.querySelectorAll("button");
    readout = content.querySelector(".heat-value");
    listen(slider, "input", () => select(slider.valueAsNumber));
    listen(previous, "click", () => select(active - 1));
    listen(next, "click", () => select(active + 1));
    listen(resume, "click", () => {
      preview = -1;
      update();
    });
    listen(compare, "click", () => {
      if (!fresh() || !panel.open) return;
      const bin = bins[active];
      if (!bin || bin.changeS === null || !store.seekDistance(bin.endM)) return;
      state.playing = false;
      review.fitPending = false;
      store.setAnalysisRange(bin.startM, bin.endM);
      preview = -1;
      openCard();
    });
  }

  function show(index) {
    if (index === active) return;
    for (const { nodes } of groups) {
      nodes[active]?.classList.remove("heat-current");
      nodes[index]?.classList.add("heat-current");
    }
    active = index;
    const bin = heat.bins[index];
    const bounds = bin
      ? `${metres(bin.startM)}–${metres(bin.endM)} м`
      : "Курсор вне шкалы";
    const result = label(bin?.changeS);
    slider.classList.toggle("heat-unset", !bin);
    slider.value = String(Math.max(0, index));
    slider.setAttribute("aria-valuetext", `${bounds}, ${result}`);
    previous.disabled = index <= 0;
    next.disabled = index === heat.bins.length - 1;
    compare.disabled = !bin || bin.changeS === null;
    readout.firstElementChild.textContent = bounds;
    readout.lastElementChild.textContent = result;
  }

  // Preview without moving the shared cursor, changing playback or fitting the camera.
  function select(index) {
    if (!fresh() || !panel.open || !heat?.bins[index]) return;
    preview = index;
    previewRange = state.range;
    update();
  }
  function update() {
    if (!panel.open || !fresh()) return;
    if (!heat) prepare();
    if (!slider) return;
    const visibility = `${state.series.a}:${state.series.b}`;
    if (visibility !== lastVisibility) {
      lastVisibility = visibility;
      for (const { group, role } of groups)
        group.style.display = state.series[role] ? "" : "none";
    }
    const cursor = state.cursorM;
    // A new chart selection or ranked loss supersedes the local preview.
    if (preview >= 0 && previewRange !== state.range) preview = -1;
    const pinned = preview >= 0;
    if (resume.disabled !== !pinned) {
      resume.disabled = !pinned;
      readout.setAttribute("aria-live", pinned ? "polite" : "off");
    }
    if (pinned) return show(preview);
    let index = heat.indexAt(cursor);
    // A card seeks to its shared exit. Keep the selected interval highlighted there.
    if (!state.playing && cursor === state.range[1]) {
      const first = heat.indexAt(state.range[0]);
      const bin = heat.bins[first];
      if (bin && bin.startM === state.range[0] && bin.endM === cursor)
        index = first;
    }
    show(index);
  }
  function toggle() {
    if (!fresh()) return;
    if (review.heatOpen !== panel.open) review.heatOpen = panel.open;
    preview = -1;
    if (layer) {
      layer.style.display = panel.open ? "" : "none";
      scene.classList.toggle("heat-active", panel.open);
    }
    update();
  }
  listen(panel, "toggle", toggle);
  if (review.heatOpen) {
    panel.open = true;
    toggle();
  }
  return { update, select };
}
