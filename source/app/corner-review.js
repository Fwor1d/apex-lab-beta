const number = new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const metres = (d) => number.format(d) + " м";
const names = {
  release: "отпускание тормоза",
  minimum: "минимум скорости",
  acceleration: "начало разгона",
  exit: "выход",
};

function signed(value, unit) {
  if (!Number.isFinite(value)) return "";
  if (value === 0) return "0,0 " + unit;
  if (Math.abs(value) < 0.05) return "менее 0,1 " + unit;
  return (value > 0 ? "+" : "−") + number.format(Math.abs(value)) + " " + unit;
}

// Only report the difference when both measured values exist. Keep the
// minimum speed difference distinct from the offset of its position.
export function cornerDifference(corner, key) {
  if (!corner) return "";
  const d = corner.differences;
  const position = signed(d[key], "м");
  if (key !== "minSpeedAtM") return position;
  const speed = Number.isFinite(d.minSpeedMps)
    ? signed(d.minSpeedMps * 3.6, "км/ч")
    : "";
  return [speed, position].filter(Boolean).join(" · ");
}

export function cornerTimeline(episode, section) {
  const { startM, endM } = section;
  const pct = (d) => (100 * (d - startM)) / (endM - startM);
  function lane(role) {
    const brake = episode[role],
      speed = section[role];
    function mark(kind, d) {
      return Number.isFinite(d) && d >= startM && d <= endM
        ? `<i class="corner-${kind}" style="left:${pct(d)}%"></i>`
        : "";
    }
    return `<div class="corner-lane identity-${role}">
      <b>${role.toUpperCase()}</b>
      <div>
        <i class="corner-brake" style="left:${pct(brake.startM)}%;width:${pct(brake.endM) - pct(brake.startM)}%"></i>
        ${mark("minimum", speed.minSpeedAtM)}
        ${mark("rise", speed.accelerationM)}
      </div>
    </div>`;
  }
  // The accessible numeric equivalents are in the card's two tables.
  return `<div class="corner-timeline" aria-hidden="true">
    <div class="corner-axis"><span>${metres(startM)}</span><span>${metres(endM)}</span></div>
    <div class="corner-lanes">${lane("a")}${lane("b")}<i class="corner-cursor" hidden></i></div>
    <div class="corner-key"><span>▬ Тормоз</span><span>◆ Минимум</span><span>▲ Разгон</span></div>
  </div>`;
}

export function cornerParts(corner, label, enabled) {
  if (!corner.parts.length)
    return '<p class="corner-unavailable">Недостаточно данных для разбивки времени по отрезкам.</p>';
  const rows = corner.parts.map((part, i) => {
    const events = part.events.map((key) => names[key]).join(" и ");
    const tone =
      Math.abs(part.changeS) < 0.0005
        ? "even"
        : part.changeS > 0
          ? "loss"
          : "gain";
    return `<button type="button" data-corner-part="${i}" ${enabled ? "" : "disabled"}>
      <span>${metres(part.startM)} – ${metres(part.endM)}</span>
      <strong class="corner-${tone}">${label(part.changeS)}</strong>
      <small>Конец отрезка · ${events}</small>
    </button>`;
  });
  return `<section class="corner-parts" aria-label="Изменение времени по отрезкам">
    <h3>Время по отрезкам</h3>
    <p>Для каждого события берём бо́льшую из двух дистанций A и B. Границы одинаковы для обоих кругов.</p>
    ${rows.join("")}
    <p>${enabled ? "Нажмите на отрезок, чтобы выделить его на графике Δ. Курсор встанет в конце отрезка." : "Включите B, чтобы перейти к графику Δ."}</p>
  </section>`;
}
