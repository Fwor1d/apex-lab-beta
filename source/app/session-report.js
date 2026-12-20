import { coachFor } from "./data/lap-coach.js";
import { coachHTML } from "./lap-coach.js";
import { lossReview } from "./data/measured-events.js";
import { compareSection } from "./data/section-comparison.js";
import { sectionTimeLabel } from "./native-events.js";
import { escapeHTML } from "./sessions.js";
import { referenceLabel } from "./track-atlas.js";

const missing = "Недостаточно данных";
const format = (n, digits = 1) =>
  n.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const metres = (n) => (Number.isFinite(n) ? format(n) + " м" : missing);
const speed = (n) => (Number.isFinite(n) ? format(n * 3.6) + " км/ч" : missing);
function duration(n) {
  if (!Number.isFinite(n)) return missing;
  const ms = Math.round(n * 1000);
  return (
    Math.floor(ms / 60000) +
    ":" +
    ((ms % 60000) / 1000).toFixed(3).padStart(6, "0")
  );
}

function card(section, episode, rank, active) {
  const { startM, endM, changeS } = section;
  const row = (label, value) =>
    `<tr><th scope="row">${label}</th><td>${value("a")}</td><td>${value("b")}</td></tr>`;
  return `<section class="sr-card">
    <div class="sr-row"><span>${rank ? "Потеря №" + rank : ""}${rank && active ? " · " : ""}${active ? "Выбранный участок" : ""}</span>
    <strong class="${changeS > 0 ? "sr-loss" : changeS < 0 ? "sr-gain" : ""}">${sectionTimeLabel(changeS)}</strong></div>
    <h3>${format(startM)}–${metres(endM)}</h3>
    <table><thead><tr><th scope="col">Показатель</th><th scope="col">A</th><th scope="col">B</th></tr></thead>
    <tbody>${episode ? row("Торможение", (r) => metres(episode[r].startM)) + row("Отпускание тормоза", (r) => metres(episode[r].endM)) : ""}
    ${row("Минимальная скорость", (r) => speed(section[r].minSpeedMps))}
    ${row("Начало разгона", (r) => metres(section[r].accelerationM))}
    ${row("Скорость на выходе", (r) => speed(section[r].exitMps))}
    </tbody></table>
  </section>`;
}

// Construct the entire shareable document from a small allowlist. No source
// strings except lap numbers, no file metadata, sample arrays or serialized state.
export function reportBody(state, analysis, reference = "", priorities = null) {
  const a = analysis?.summary;
  if (
    !a ||
    !state.loaded ||
    state.source.mode !== "real" ||
    !["ready", "partial"].includes(state.analysisStatus.phase) ||
    !state.pair ||
    state.pair.sessionId !== a.pair.sessionId ||
    state.pair.a !== a.pair.a ||
    state.pair.b !== a.pair.b
  )
    return null;
  const { losses, timed, episodes } = lossReview(analysis);
  const selection = state.nativeReview.selection;
  const match = (ep) =>
    ep.startM === selection?.startM && ep.endM === selection?.endM;
  const rank = losses.findIndex(match);
  const selected =
    rank < 0 &&
    selection &&
    compareSection(analysis, selection.startM, selection.endM);
  const extra = selected ? card(selected, episodes.find(match), 0, true) : "";
  const cards = losses
    .map((ep, i) =>
      card(compareSection(analysis, ep.startM, ep.endM), ep, i + 1, i === rank),
    )
    .join("");
  const lap = (role, id, time) =>
    `<div><span>${role} · круг ${escapeHTML(id)}</span><strong>${duration(time)}</strong></div>`;
  const kind =
    state.source.kind === "synthetic"
      ? "TEST · синтетические данные"
      : "LMU · локальная запись";
  return `<article class="lap-sheet">
    <header><div class="sr-row"><b>APEX LAB</b><span>${kind}</span></div>
    <h2>Сравнение кругов A/B</h2>
    <p>${escapeHTML(reference || "Конфигурация не определена")}</p>
    <div class="sr-times">${lap("A", a.pair.a, a.recordedA)}${lap("B", a.pair.b, a.recordedB)}</div>
    <p>Полный круг · <strong>${sectionTimeLabel(a.recordedDifferenceS)}</strong></p></header>
    ${priorities ? `<h2>Тренер · На следующий заезд</h2><div data-report-coach>${coachHTML(priorities)}</div>` : ""}
    ${extra}
    <h2>Где потеряно время</h2>
    <p>Сопоставлено участков с непрерывным временем · ${timed} из ${episodes.length}</p>
    ${cards || `<p>${timed ? "На проверенных участках B не проигрывает A." : "Недостаточно данных для сравнения участков A/B."}</p>`}
    <footer><h3>Как читать результат</h3>
    <p>Наблюдение по двум кругам. Общее покрытие Δ · ${Number.isFinite(a.coverage) ? format(a.coverage * 100) + " %" : missing}. ${a.phase === "partial" ? "Есть ограничения каналов или покрытия." : ""}</p>
    <p>Время полного круга взято из записи. В карточках показано изменение Δ B − A на общих границах. Список охватывает до пяти потерь и не объясняет всю разницу за круг.</p>
    <p>Скорости на выходе сравниваются в конце участка. Начало разгона определяется по устойчивому росту скорости. Пропуски не заменяются нулём. Причины потерь не установлены.</p></footer>
  </article>`;
}

// The preview and the standalone file share the same static HTML and CSS.
const styles = `
.lap-sheet{--ink:#f2f5ee;--sub:#b3beb6;--panel:#191f1b;--stroke:#364238;--accent:#c9fc60;--loss:#ff928a;color:var(--ink);font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;max-width:760px;margin:16px auto;overflow-wrap:anywhere}
.lap-sheet header,.lap-sheet .sr-card,.lap-sheet footer{display:block;background:var(--panel);border:1px solid var(--stroke);border-radius:14px;padding:clamp(12px,3vw,24px);margin:14px 0;break-inside:avoid}
.lap-sheet .priority-list{display:grid;grid-template-columns:1fr;gap:10px}
.lap-sheet .priority-item{display:grid;gap:5px;padding:14px;border:1px solid var(--stroke);border-radius:12px;background:var(--panel);break-inside:avoid}
.lap-sheet .priority-head{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px}
.lap-sheet .priority-head strong{color:var(--loss)}
.lap-sheet .priority-action{font-weight:600}
.lap-sheet .priority-evidence{color:var(--sub);font-size:13px}
.lap-sheet header{border-top:3px solid var(--accent)}
.lap-sheet .sr-row,.lap-sheet .sr-times{display:flex;justify-content:space-between;align-items:baseline;gap:4px 14px;flex-wrap:wrap}
.lap-sheet .sr-row{font-size:14px;color:var(--sub)}
.lap-sheet b,.lap-sheet .sr-gain{color:var(--accent)}
.lap-sheet .sr-loss{color:var(--loss)}
.lap-sheet h2,.lap-sheet h3{margin:8px 0 4px;line-height:1.25;color:var(--ink);font-size:20px}
.lap-sheet>h2{margin-top:24px}
.lap-sheet p{color:var(--sub);margin:6px 0;font-size:14px}
.lap-sheet p strong{color:var(--ink)}
.lap-sheet .sr-times{margin:16px 0;border-block:1px solid var(--stroke);padding:12px 0}
.lap-sheet .sr-times div{flex:1}
.lap-sheet .sr-times strong{display:block;font-size:clamp(18px,4vw,27px);line-height:1.4}
.lap-sheet table{width:100%;min-width:0;table-layout:fixed;border-collapse:collapse;font-size:14px}
.lap-sheet th,.lap-sheet td{padding:9px 3px;border-bottom:1px solid var(--stroke);text-align:right;white-space:normal;overflow-wrap:anywhere;line-height:1.35}
.lap-sheet th:first-child{text-align:left;width:42%;color:var(--sub);font-weight:400}
.lap-sheet tr:last-child>*{border-bottom:0}
@media(max-width:500px){
.lap-sheet tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-top:1px solid var(--stroke);padding:8px 0}
.lap-sheet tbody th:first-child{width:auto;grid-column:1/-1}
.lap-sheet tbody td,.lap-sheet tbody th{padding:2px 0;text-align:left;border:0}
.lap-sheet thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.lap-sheet td::before{content:"A ";color:var(--sub)}
.lap-sheet td:last-child::before{content:"B "}
}
@media print{.lap-sheet{--panel:white;--ink:black;--sub:#333;--accent:#245728;--loss:#9b271c;font-size:12px}.lap-sheet>h2{break-after:avoid}}`;

export function reportDocument(body) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>APEX LAB · Сравнение кругов</title><style>body{background:#101311;margin:12px}@media print{body{background:white}}${styles}</style></head><body>${body}</body></html>`;
}

export async function mountReport(root, store) {
  const host = root.querySelector("[data-session-report]");
  if (!host) return;
  const { source } = store;
  const analysis = source.analysis;
  const state = store.snapshot();
  const current = () =>
    host.isConnected && store.source === source && source.analysis === analysis;
  const [reference, priorities] = await Promise.all([
    referenceLabel(state).catch(() => ""),
    coachFor(source),
  ]);
  if (!current()) return;
  const body = reportBody(state, analysis, reference, priorities);
  if (!body) {
    host.textContent =
      "Пара изменилась. Откройте актуальное сравнение в телеметрии.";
    return;
  }
  host.innerHTML = `<style>${styles}</style><div class="row"><button type="button" class="primary" data-save-report>Сохранить HTML</button><a href="#telemetry">К телеметрии</a></div>
    <p class="notice">Файл открывается без интернета. В нём только итоговые значения, без исходной записи и координат.</p>${body}`;
  host.querySelector("[data-save-report]").onclick = () => {
    if (!current()) return;
    const url = URL.createObjectURL(
      new Blob([reportDocument(body)], { type: "text/html;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "apex-lab-ab.html";
    host.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
}
