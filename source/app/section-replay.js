import { bestLap } from "./data/pedal-training.js";
import { lowerBound } from "./data/measured-analysis.js";

// Heading is only a local path tangent between two adjacent measured points.
// Use a neutral marker if no continuous pair exists around the sample.
export function tangent(lap, point) {
  const { samples, links } = lap;
  const i = lowerBound(samples, point.timeS, (p) => p.timeS);
  if (samples[i]?.timeS !== point.timeS) return null;
  const prev = links[i] ? samples[i - 1] : point;
  const next = links[i + 1] ? samples[i + 1] : point;
  const dx = next.x - prev.x,
    dy = prev.y - next.y;
  return Math.hypot(dx, dy) > 1e-6
    ? (Math.atan2(dy, dx) * 180) / Math.PI
    : null;
}
export function replayPanel() {
  return `<div class="replay-panel" hidden>
    <div class="replay-row"><strong>Повтор A/B</strong>
    <span class="identity-a" id="replay-a"></span><span class="identity-b" id="replay-b"></span>
    <button type="button" data-train-section>Повторить на педалях</button>
    <button type="button" data-replay-stop>К общей дистанции</button></div>
    <div id="replay-hint"></div>
  </div>`;
}
const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
export function syncReplay(root, s) {
  const panel = root.querySelector(".replay-panel"),
    slider = root.querySelector("#cursor");
  if (!panel || !slider) return;
  const r = s.replay;
  if (panel.hidden === !!r) {
    panel.hidden = !r;
    slider.min = r ? 0 : s.analysisStatus.bounds[0];
    slider.max = r ? r.durationS : s.analysisStatus.bounds[1];
    slider.setAttribute(
      "aria-label",
      r ? "Время повтора от входа, с" : "Дистанция общего курсора B",
    );
    slider.closest(".real-playback").classList.toggle("replaying", !!r);
  }
  if (!r) return;
  if (Number(slider.max) !== r.durationS) slider.max = r.durationS;
  for (const role of ["a", "b"]) {
    const txt =
      role.toUpperCase() +
      " · " +
      number.format(r[role + "M"]) +
      " м" +
      (r[role + "Done"] ? " · выход" : "");
    const span = panel.querySelector("#replay-" + role);
    if (span.textContent !== txt) span.textContent = txt;
  }
  const hint = panel.querySelector("#replay-hint");
  const text =
    (s.spatialStatus.pairAvailable
      ? ""
      : "Нет совместимых координат A/B. Повтор идёт на графиках. ") +
    "Общий старт, у каждого свой темп. Δ по дистанции B. На выходе машины ждут друг друга.";
  if (hint.textContent !== text) hint.textContent = text;
}

export function bindReplay(root, store, render) {
  const s = store.state;
  const screen = root.querySelector(".real-analysis");
  if (!screen) return;
  screen.addEventListener("click", async (event) => {
    if (event.target.closest("[data-train-section]")) {
      const selection = s.replay ?? s.nativeReview.selection;
      if (!selection) return;
      const { startM, endM } = selection;
      s.playing = false;
      s.pedalTarget = {
        startM,
        endM,
        lapId: bestLap(store.source.analysis, startM, endM),
      };
      location.hash = "pedals";
      return;
    }
    if (event.target.closest("[data-replay-stop]")) {
      store.stopReplay();
      root.querySelector("#play")?.focus({ preventScroll: true });
      return;
    }
    const button = event.target.closest("[data-replay-section]");
    if (!button) return;
    const source = store.source,
      analysis = source.analysis;
    const startM = Number(button.dataset.start),
      endM = Number(button.dataset.end);
    s.playing = false;
    const route = s.route,
      mode = s.mode;
    if (s.spatialStatus.phase === "idle") await store.loadTrajectory();
    if (
      source !== store.source ||
      analysis !== source.analysis ||
      route !== s.route ||
      mode !== s.mode ||
      s.nativeReview.selection?.startM !== startM ||
      s.nativeReview.selection?.endM !== endM
    )
      return;
    if (!store.startReplay(startM, endM)) return;
    s.mode = s.spatialStatus.pairAvailable ? "map" : "pitwall";
    s.signals = Array.from(new Set(["speed", "brake", "delta", ...s.signals]));
    s.nativeReview.cardOpen = true;
    s.pairOpen = false;
    s.playing = true;
    render();
    const focus = root.querySelector("#play");
    const dock = root.querySelector(".real-analysis-dock");
    const surface =
      root.querySelector(".native-stage") ??
      (dock && getComputedStyle(dock).position === "static"
        ? dock
        : root.querySelector(".real-trace-dock"));
    surface?.scrollIntoView({ block: "start", behavior: "instant" });
    focus?.focus({ preventScroll: true });
  });
}
