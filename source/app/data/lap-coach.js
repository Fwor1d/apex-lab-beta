import { lossReview } from "./measured-events.js";
import { compareSection, sectionTimeChange } from "./section-comparison.js";

// A is always the reference. The denominator includes B and excludes A.
export const MIN_RUNS = 3;
const visibleLoss = (seconds) => Number.isFinite(seconds) && seconds >= 0.0005;
const number = (v, digits = 1) =>
  v.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const metres = (v) => number(v) + " м";

function observation(section, analysis) {
  const { a, b, endM } = section;
  const exit = metres(endM);
  const rows = [
    [
      "exitMps",
      "На выходе",
      "км/ч",
      "speed",
      "На следующем круге сравни скорость с A в точке " + exit + ".",
    ],
    [
      "minSpeedMps",
      "Минимум скорости",
      "км/ч",
      "speed",
      "Сравни минимальную скорость на этом же участке.",
    ],
    [
      "accelerationM",
      "Начало устойчивого разгона",
      "м",
      "speed",
      "Сверь начало роста скорости на графике и скорость на выходе.",
    ],
  ];
  for (const [key, label, unit, channel, action] of rows) {
    if (![a[key], b[key]].every(Number.isFinite)) continue;
    const factor = unit === "км/ч" ? 3.6 : 1;
    const left = number(a[key] * factor),
      right = number(b[key] * factor);
    if (left === right) continue;
    return {
      channel,
      fact: label + " · A " + left + " " + unit + " / B " + right + " " + unit,
      action,
    };
  }
  // With no visible speed difference, only the observed change in time is established.
  return {
    channel: "delta",
    fact:
      "Δ B − A на входе " +
      number(
        analysis.sample(analysis.summary.pair.b, "deltaS", section.startM),
        3,
      ) +
      " с, на выходе " +
      number(analysis.sample(analysis.summary.pair.b, "deltaS", endM), 3) +
      " с.",
    action: "Сверь изменение Δ на этом участке со следующим кругом.",
  };
}

function sameConfiguration(a, b) {
  return (
    ["circuitId", "layoutId"].every((key) => {
      const v = a.context?.[key];
      return (
        typeof v === "string" &&
        !!v.trim() &&
        !/^unknown(?:-|$)/i.test(v) &&
        v === b.context?.[key]
      );
    }) &&
    a.provenance.distanceBasis === b.provenance.distanceBasis &&
    a.provenance.sessionId === b.provenance.sessionId &&
    a.provenance.sha256 === b.provenance.sha256 &&
    a.kind === b.kind
  );
}

export function evidenceLabel(hits, total, complete) {
  if (!complete || total === 1)
    return "Наблюдение по двум кругам. Недостаточно данных для повторяемости.";
  const basis =
    "Потеря времени в " + hits + " из " + total + " сопоставимых кругов.";
  if (total < MIN_RUNS)
    return basis + " Недостаточно данных для повторяемости.";
  return (
    basis +
    (hits === 1
      ? " Разовый эпизод в этой записи."
      : hits * 2 > total
        ? " Потеря повторяется."
        : " Нет устойчивого большинства.")
  );
}

async function prepare(source, analysis) {
  const { a, b, sessionId } = analysis.summary.pair;
  if (
    ![a, b].every((id) => source.eligibleForPair(id)) ||
    sessionId !== source.descriptor.id
  )
    return [];
  const reference = analysis.profiles[a];
  const { losses } = lossReview(analysis);
  const priorities = losses
    .slice(0, 3)
    .filter((ep) => visibleLoss(ep.changeS))
    .map((ep, rank) => {
      const section = compareSection(analysis, ep.startM, ep.endM);
      return {
        rank,
        startM: ep.startM,
        endM: ep.endM,
        changeS: section.changeS,
        range: number(ep.startM) + "–" + metres(ep.endM),
        loss: number(section.changeS, 3) + " с",
        ...observation(section, analysis),
        hits: 1,
        total: 1,
      };
    });
  if (!priorities.length) return [];
  let complete = sameConfiguration(reference, analysis.profiles[b]);
  const seen = new Set([a, b]);
  if (complete) {
    try {
      complete = await source.visitComparisons(analysis, (other) => {
        const pair = other.summary.pair;
        if (
          pair.a !== a ||
          pair.sessionId !== sessionId ||
          seen.has(pair.b) ||
          !source.eligibleForPair(pair.b) ||
          other.profiles[a] !== reference ||
          !sameConfiguration(reference, other.profiles[pair.b])
        )
          return;
        seen.add(pair.b);
        for (const row of priorities) {
          const change = sectionTimeChange(other, row.startM, row.endM);
          if (!Number.isFinite(change)) continue;
          row.total++;
          if (visibleLoss(change)) row.hits++;
        }
      });
    } catch {
      complete = false;
    }
  }
  if (source.analysis !== analysis) return [];
  return priorities.map((row) =>
    Object.freeze({
      ...row,
      evidence: evidenceLabel(row.hits, row.total, complete),
    }),
  );
}

// One result per immutable pair, including while checks are in progress.
const cache = new WeakMap();
export function coachFor(source) {
  const active = source.analysis;
  if (!active) return Promise.resolve([]);
  if (!cache.has(active)) cache.set(active, prepare(source, active));
  return cache.get(active);
}
