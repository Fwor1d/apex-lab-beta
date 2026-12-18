import { measuredEvents } from "./data/measured-events.js";

const rows = [
  ["startM", "Начало торможения"],
  ["endM", "Отпускание тормоза"],
  ["minSpeedAtM", "Мин. скорость"],
  ["sustainedThrottleM", "Подача газа"],
  ["fullThrottleM", "Полный газ"],
];
const format = (n, digits = 1) =>
  n.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const signed = (n, digits) => (n > 0 ? "+" : "") + format(n, digits);
const distance = (n) => format(n) + " м";

export function mountEventPanel(host, store, listen, focusEvent) {
  const panel = host.querySelector(".native-events");
  if (!panel) return null;
  const source = store.source,
    analysis = source.analysis,
    state = store.state;
  const synthetic = source.descriptor.kind === "synthetic";
  const body = panel.querySelector(".event-comparison");
  let pairs,
    index = 0,
    selected = null,
    visibility;
  const marker = host.querySelector("#native-event-point");

  function draw() {
    visibility = [state.series.a, state.series.b];
    const pair = pairs[index];
    if (!pair) {
      body.textContent = "Нет полных эпизодов с однозначным совпадением A и B.";
      return;
    }
    const change = pair.changeS;
    const time =
      change === null
        ? "Δ недоступна"
        : Math.abs(change) < 0.0005
          ? "Δ менее 0,001 с"
          : `B ${change > 0 ? "теряет" : "выигрывает"} ${format(Math.abs(change), 3)} с`;
    const cell = (role, key, label) => {
      const zone = pair[role],
        d = zone[key];
      if (!Number.isFinite(d)) return "<td>—</td>";
      const point = state.series[role] && source.positionAt(state[role], d);
      const enabled = point && source.timeAt(state.b, d) !== null;
      const speed =
        key === "minSpeedAtM"
          ? `<small>${format(zone.minSpeedMps * 3.6)} км/ч</small>`
          : "";
      const value = distance(d);
      return `<td><button class="identity-${role}" data-point="${key}" data-role="${role}" aria-label="${label}, ${role.toUpperCase()}, ${value}${speed ? ", " + format(zone.minSpeedMps * 3.6) + " км/ч" : ""}" ${enabled ? "" : "disabled"}>${value}${speed}</button></td>`;
    };
    body.innerHTML = `
      <label class="field"><span>${synthetic ? "TEST · синтетические данные" : "REAL · по измерениям"} · Эпизод торможения</span>
      <select class="event-zone">${pairs.map((p, i) => `<option value="${i}" ${i === index ? "selected" : ""}>${i + 1} · ${distance(p.startM)} – ${distance(p.endM)}</option>`).join("")}</select></label>
      <p class="event-result">${time} <span>на общем отрезке</span></p>
      <table><thead><tr><th>Точка</th><th class="identity-a">A</th><th class="identity-b">B</th><th>B − A</th></tr></thead>
      <tbody>${rows
        .map(([key, label]) => {
          const a = pair.a[key],
            b = pair.b[key];
          const diff =
            Number.isFinite(a) && Number.isFinite(b)
              ? signed(b - a, 1) + " м"
              : "—";
          return `<tr><th scope="row">${label}</th>${cell("a", key, label)}${cell("b", key, label)}<td>${diff}</td></tr>`;
        })
        .join("")}</tbody></table>
      <p>Выберите дистанцию, чтобы перейти к точке. Значок «—» означает отсутствие подтверждённого значения. Для перехода нужны видимый путь, позиция и привязка времени.</p>
      <p>Плюс в метрах означает, что B достиг точки дальше по трассе. Изменение Δ за отрезок не устанавливает причину разницы во времени. Отрезки могут пересекаться.</p>`;
  }
  listen(panel, "toggle", () => {
    if (panel.open) {
      pairs ??= measuredEvents(analysis);
      draw();
    } else {
      selected = null;
      marker.style.display = "none";
    }
  });
  listen(body, "change", (e) => {
    if (!e.target.matches(".event-zone")) return;
    index = e.target.selectedIndex;
    selected = null;
    marker.style.display = "none";
    draw();
    body.querySelector(".event-zone").focus({ preventScroll: true });
  });
  listen(body, "click", (e) => {
    const button = e.target.closest("button[data-point]");
    if (!button || button.disabled || !pairs) return;
    const { role, point: key } = button.dataset;
    const d = pairs[index][role][key];
    const p = source.positionAt(state[role], d);
    if (!p || !state.series[role] || source.timeAt(state.b, d) === null) return;
    state.playing = false;
    selected = { role, d };
    marker.setAttribute("class", "native-" + role);
    marker.setAttribute("cx", p.x);
    marker.setAttribute("cy", -p.y);
    focusEvent(p, d);
  });
  return (unit) => {
    if (!panel.open || !pairs) return;
    if (visibility[0] !== state.series.a || visibility[1] !== state.series.b)
      draw();
    if (!selected) return;
    if (!state.series[selected.role] || state.cursorM !== selected.d) {
      marker.style.display = "none";
      selected = null;
      return;
    }
    marker.style.display = "";
    marker.setAttribute("r", 14 * unit);
  };
}
