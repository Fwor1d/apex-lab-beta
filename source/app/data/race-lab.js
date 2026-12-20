import { lapTime } from "./demo-model.js";

// The native adapter publishes lap summaries, not raw fuel samples or stop events.
// Only the explicit demonstration has a known stop and level readings.
function demoRows() {
  const seconds = [
    lapTime(1),
    lapTime(2),
    lapTime(3),
    null,
    116.92,
    85.65,
    85.88,
    85.93,
    99.74,
    86.04,
    86.12,
    86.23,
    null,
  ];
  const levels = [
    35.6,
    32.95,
    30.2,
    27.54,
    24.9,
    42.5,
    39.85,
    37.1,
    null,
    31.4,
    28.65,
    26,
    23.36,
    22.1,
  ];
  return seconds.map((timeS, i) => ({
    id: String(i + 1),
    number: i + 1,
    timeS,
    complete: timeS !== null,
    pit: i === 3 || i === 4,
    valid: true,
    fuelStartL: levels[i],
    fuelEndL: levels[i + 1],
  }));
}

const fields = ["track", "layout", "car", "carClass"];

function sameRecording(source, lap) {
  return (
    !!source.id &&
    lap.sessionId === source.id &&
    lap.kind === source.kind &&
    lap.validation?.metadataComplete !== false &&
    (!lap.metadata ||
      fields.every((key) => lap.metadata[key] === source.metadata?.[key]))
  );
}

function recordedRows(source) {
  return source.laps.map((lap, i) => {
    const v = lap.validation ?? {};
    const number =
      Number.isSafeInteger(v.lapNumber) && v.lapNumber >= 0
        ? v.lapNumber
        : null;
    return {
      id: String(lap.id),
      number,
      timeS:
        Number.isFinite(v.recordedTimeS) && v.recordedTimeS > 0
          ? v.recordedTimeS
          : null,
      complete:
        v.completed === true &&
        v.lapSequenceContinuous === true &&
        (i > 0 || v.startDerivedFromLapTime === true),
      pit:
        v.pitStateKnown !== false && typeof v.pit === "boolean" ? v.pit : null,
      valid:
        number !== null &&
        v.timingAgreement === true &&
        lap.eligible === true &&
        v.eligible === true &&
        sameRecording(source, lap) &&
        (source.kind === "synthetic" ||
          (source.kind === "telemetry-derived" &&
            lap.source_verified === true &&
            lap.certified_valid === true)),
      fuelStartL: null,
      fuelEndL: null,
    };
  });
}

function comparableContext(source) {
  const meta = source.metadata;
  if (
    !source.id ||
    source.comparisonAllowed === false ||
    fields.some(
      (key) =>
        typeof meta?.[key] !== "string" ||
        !meta[key].trim() ||
        meta[key].trim() === "не установлено" ||
        /^unknown(?:-|$)/i.test(meta[key].trim()),
    )
  )
    return false;
  // Never merge contexts by an atlas alias or the user-corrected reference.
  return source.laps.every((lap) => sameRecording(source, lap));
}

const adjacent = (a, b) =>
  Number.isSafeInteger(a?.number) && b?.number === a.number + 1;

function detectedStops(rows, demo) {
  if (demo)
    return new Map([
      [
        "4",
        {
          kind: "confirmed",
          reason: "DEMO · учебный пит с дозаправкой",
        },
      ],
    ]);
  const result = new Map();
  for (let i = 1; i < rows.length; i++) {
    if (
      rows[i].pit !== true ||
      rows[i - 1].pit !== false ||
      !adjacent(rows[i - 1], rows[i])
    )
      continue;
    let last = i;
    while (rows[last + 1]?.pit === true && adjacent(rows[last], rows[last + 1]))
      last++;
    if (rows[last + 1]?.pit === false && adjacent(rows[last], rows[last + 1])) {
      result.set(rows[i].id, {
        kind: "estimated",
        reason:
          "В записи отмечен пит-лейн. Остановка и точная граница не подтверждены.",
      });
    }
    i = last;
  }
  return result;
}

function pitBoundaries(rows, demo, override) {
  const observed = detectedStops(rows, demo);
  const selected =
    override == null ? observed : new Set(Array.from(override, String));
  const pits = [];
  for (let i = 0; i + 1 < rows.length; i++) {
    const here = rows[i],
      next = rows[i + 1];
    if (!selected.has(here.id)) continue;
    const boundary = observed.get(here.id) ?? {
      kind: "manual",
      reason: "Граница задана вручную",
    };
    const confirmed = boundary.kind === "confirmed";
    pits.push({ after: here.id, before: next.id, ...boundary, confirmed });
    // A single In Pits=true lap doesn't say which side of the line was used.
    // Mark both roles only when both laps overlap the lane or the user set them.
    if (
      adjacent(here, next) &&
      (boundary.kind !== "estimated" || next.pit === true)
    ) {
      here.inLap = true;
      next.outLap = true;
    }
  }
  return pits;
}

function classify(lap, removed) {
  const reason = !lap.complete
    ? "Неполный круг"
    : lap.inLap || lap.outLap || lap.pit
      ? "Пит-лейн или граница стинта"
      : lap.pit === null
        ? "Состояние пит-лейна неизвестно"
        : lap.timeS === null
          ? "Нет времени круга"
          : !lap.valid
            ? "Проверка записи не пройдена"
            : "";
  const start = lap.fuelStartL,
    end = lap.fuelEndL;
  const levels = start !== null && end !== null;
  const refuel = levels && end > start;
  const eligible = !reason && !refuel;
  const excluded = eligible && removed.has(lap.id);
  return {
    ...lap,
    inLap: !!lap.inLap,
    outLap: !!lap.outLap,
    refuel,
    burnL: eligible && levels && start > end ? start - end : null,
    eligible,
    included: eligible && !excluded,
    excluded,
    reason:
      reason ||
      (refuel ? "Рост уровня топлива" : excluded ? "Исключён вручную" : ""),
  };
}

const ascending = (a, b) => a - b;
function quantile(sorted, fraction) {
  if (!sorted.length) return null;
  const offset = fraction * (sorted.length - 1);
  const lo = Math.floor(offset),
    hi = Math.ceil(offset);
  return sorted[lo] + (offset - lo) * (sorted[hi] - sorted[lo]);
}

function stintSummary(index, laps) {
  const used = laps.filter((lap) => lap.included);
  const times = used.map((lap) => lap.timeS);
  const sorted = times.slice().sort(ascending);
  const n = Math.floor(times.length / 2);
  const fuelUsed = used.filter((lap) => lap.burnL !== null);
  return {
    index,
    laps,
    used,
    fuelUsed,
    medianS: quantile(sorted, 0.5),
    spreadS: n ? quantile(sorted, 0.75) - quantile(sorted, 0.25) : null,
    changeS: n
      ? quantile(times.slice(-n).sort(ascending), 0.5) -
        quantile(times.slice(0, n).sort(ascending), 0.5)
      : null,
    burnL: fuelUsed.length
      ? fuelUsed.reduce((sum, l) => sum + l.burnL, 0) / fuelUsed.length
      : null,
    highBurnL: fuelUsed.length
      ? fuelUsed.reduce((max, l) => Math.max(max, l.burnL), 0)
      : null,
    lastFuelL: laps.at(-1).fuelEndL,
  };
}

function coverage(laps, key) {
  const count = laps.reduce((n, lap) => n + Number(lap[key] !== null), 0);
  return !count
    ? "unavailable"
    : count === laps.length
      ? "available"
      : "partial";
}

export function raceModel(descriptor, { excluded = [], pits } = {}) {
  const demo = descriptor.mode === "demo";
  const rows = demo ? demoRows() : recordedRows(descriptor);
  const boundaries = pitBoundaries(rows, demo, pits);
  const ends = new Set(boundaries.map((p) => p.after));
  const removed = new Set(Array.from(excluded, String));
  const laps = [],
    stints = [];
  let current = [];
  for (const raw of rows) {
    const lap = classify(raw, removed);
    lap.stint = stints.length + 1;
    current.push(lap);
    laps.push(lap);
    if (ends.has(lap.id) || raw === rows.at(-1)) {
      stints.push(stintSummary(lap.stint, current));
      current = [];
    }
  }
  const reason =
    !demo && !comparableContext(descriptor)
      ? "Не подтверждены общая запись, автомобиль, класс и конфигурация трассы."
      : stints.length < 2
        ? "Нужны два стинта в одной записи."
        : "";
  const clock = descriptor.channels?.find((c) => c.id === "timeS");
  const channels = [
    {
      label: "Время",
      unit: "с",
      status: demo ? "available" : (clock?.normalizedStatus ?? "unavailable"),
    },
    { label: "Номер круга", unit: "№", status: coverage(laps, "number") },
    { label: "Время круга", unit: "с", status: coverage(laps, "timeS") },
    { label: "Пит-лейн", unit: "да/нет", status: coverage(laps, "pit") },
    { label: "Топливо", unit: "л", status: coverage(laps, "fuelEndL") },
    ...["Шины", "Флаги", "Другие машины"].map((label) => ({
      label,
      unit: "",
      status: "unavailable",
    })),
  ];
  return {
    demo,
    laps,
    pits: boundaries,
    stints,
    comparable: !reason,
    reason,
    channels,
  };
}

// Preserve unrounded litres and lap counts. Absorb only floating-point noise
// at a boundary (e.g. 8.3 min / 83 s per lap equals exactly six laps).
function difference(a, b) {
  const d = a - b;
  return Math.abs(d) <= 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b))
    ? 0
    : d;
}

function scenario(params, laps, delay, burnL) {
  const { fuelL, tankL, reserveL, pitLossS, paceS } = params;
  const before = Math.min(delay, laps);
  const arrivalL = difference(fuelL, before * burnL);
  const result = { laps, delay, burnL };
  if (arrivalL < 0) {
    return {
      ...result,
      status: "unreachable",
      reach: false,
      shortfallL: -arrivalL,
      arrivalL: null,
      neededL: null,
      fillL: null,
      finishL: null,
      costS: null,
      totalS: null,
    };
  }
  const after = (laps - before) * burnL;
  const neededL = after + reserveL;
  const finished = before === laps;
  const costS = finished ? 0 : pitLossS;
  const shortfallL = Math.max(
    0,
    difference(neededL, finished ? arrivalL : tankL),
  );
  const fillL = finished
    ? 0
    : Math.max(0, difference(Math.min(neededL, tankL), arrivalL));
  const left = difference(arrivalL + fillL, after);
  const finishL = left < 0 ? null : left;
  return {
    ...result,
    status: finished ? "finished" : shortfallL > 0 ? "capacity" : "ok",
    reach: true,
    arrivalL,
    neededL,
    shortfallL,
    fillL,
    finishL,
    costS,
    totalS: finishL === null || paceS == null ? null : laps * paceS + costS,
  };
}

const nonnegative = (n) =>
  Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
const positive = (n) => nonnegative(n) && n > 0;
const invalid = (error) => ({ error, laps: null, scenarios: [] });
export function planRace(params) {
  const {
    mode,
    minutes,
    paceS,
    fuelL,
    burnL,
    highBurnL,
    reserveL,
    tankL,
    pitLossS,
  } = params;
  if (mode !== "time" && mode !== "laps")
    return invalid("Выберите оставшиеся круги или время.");
  const timed = mode === "time";
  if ((timed || paceS != null) && !positive(paceS))
    return invalid("Укажите положительный темп в секундах за круг.");
  if (timed && !positive(minutes))
    return invalid("Укажите оставшееся время в минутах.");
  const quotient = timed ? (minutes * 60) / paceS : params.laps;
  const nearest = Math.round(quotient);
  const laps = timed
    ? difference(quotient, nearest) === 0
      ? nearest
      : Math.ceil(quotient)
    : params.laps;
  if (
    !Number.isSafeInteger(laps) ||
    laps < 1 ||
    laps >= Number.MAX_SAFE_INTEGER
  )
    return invalid("Укажите положительное целое число кругов.");
  if (!positive(tankL) || !nonnegative(fuelL) || fuelL > tankL)
    return invalid(
      "Укажите объём бака и текущее топливо от нуля до объёма бака в литрах.",
    );
  if (!nonnegative(reserveL) || reserveL > tankL)
    return invalid("Резерв на финише должен быть от нуля до объёма бака.");
  if (!positive(burnL) || !positive(highBurnL) || highBurnL < burnL)
    return invalid(
      "Укажите расход в л/круг. Высокий расход не может быть меньше обычного.",
    );
  if (!nonnegative(pitLossS))
    return invalid("Укажите неотрицательную потерю на пите в секундах.");
  const scenarios = [0, 1, 2].map((delay) => ({
    delay,
    normal: scenario(params, laps, delay, burnL),
    high: scenario(params, laps, delay, highBurnL),
    extra: timed ? scenario(params, laps + 1, delay, burnL) : null,
    extraHigh: timed ? scenario(params, laps + 1, delay, highBurnL) : null,
  }));
  return { error: null, laps, scenarios };
}
