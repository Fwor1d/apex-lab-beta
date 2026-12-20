import { MIN_RUNS } from "./data/lap-coach.js";

// Only fixed copy and measured numbers enter these strings. The saved version
// uses the very same content, with no links back to a live analysis.
export function coachHTML(rows, interactive = false) {
  if (!rows.length)
    return "<p>Нет подтверждённых потерь для разбора. Проверьте покрытие и список участков.</p>";
  return `<div class="priority-list">${rows
    .map((row, i) => {
      const text = `<span class="priority-head"><b>${i + 1} · ${row.range}</b><strong>B теряет ${row.loss}</strong></span>
       <span class="priority-fact">${row.fact}</span>
       <span class="priority-action">${row.action}</span>
       <span class="priority-evidence">${row.evidence}</span>`;
      return interactive
        ? `<button type="button" class="priority-item" data-priority="${row.rank}">${text}<span class="priority-go">К карте и графикам →</span></button>`
        : `<section class="priority-item">${text}</section>`;
    })
    .join("")}</div>
  <p class="priority-note">Повторяемость относится к потере времени. Опора — круг A. Минимум для вывода — ${MIN_RUNS} круга помимо A. Потеря должна быть более чем в половине из них.</p>`;
}
