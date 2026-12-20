import { lowerBound } from "./measured-analysis.js";
import { sectionTimeChange } from "./section-comparison.js";

// Seconds on the common clock since GO, brake signal as a ratio. The two
// thresholds agree with the section card. Require sustained crossings for a
// drill, on both the reference and the attempt, to reject contact bounce.
export const PEDAL_POLICY = Object.freeze({
  onset: 0.1,
  release: 0.05,
  sustainS: 0.06,
  maxGapS: 0.15,
  edgeS: 0.12,
  runs: 5,
});
const { onset, release, sustainS, maxGapS, edgeS, runs } = PEDAL_POLICY;
const EPS = 1e-9;
const ratio = (v) => Number.isFinite(v) && v >= 0 && v <= 1;
const time = (p) => p.t;

export function sampleAt(samples, t) {
  if (!Number.isFinite(t) || !samples?.length) return null;
  const i = lowerBound(samples, t, time);
  const left = samples[i - 1],
    right = samples[i];
  if (!right || !ratio(right.value)) return null;
  if (right.t === t) return right.value;
  if (!left || !ratio(left.value) || right.t - left.t > maxGapS + EPS)
    return null;
  return (
    left.value +
    ((right.value - left.value) * (t - left.t)) / (right.t - left.t)
  );
}

function continuous(samples) {
  return (
    Array.isArray(samples) &&
    samples.length >= 3 &&
    samples.every(
      (p, i) =>
        Number.isFinite(p?.t) &&
        p.t >= 0 &&
        ratio(p.value) &&
        (!i ||
          (p.t > samples[i - 1].t && p.t - samples[i - 1].t <= maxGapS + EPS)),
    )
  );
}

// Interpolate the crossing only between adjacent valid measurements. Measure
// time on the new side of the threshold, not a fixed number of frames.
function crossing(samples, first, threshold, rising) {
  let edge = null;
  for (let i = first; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i];
    const entered = b.value >= threshold === rising;
    if (a.value >= threshold !== b.value >= threshold) {
      const t =
        a.t + ((threshold - a.value) * (b.t - a.t)) / (b.value - a.value);
      if (entered) edge = { t, i };
      else {
        if (edge && t - edge.t >= sustainS - EPS) return edge;
        edge = null;
      }
    }
    if (edge && b.t - edge.t >= sustainS - EPS) return edge;
  }
  return null;
}

function press(samples) {
  if (
    !continuous(samples) ||
    samples[0].value >= onset ||
    samples.at(-1).value >= release
  )
    return null;
  const start = crossing(samples, 1, onset, true);
  if (!start) return null;
  const end = crossing(samples, start.i + 1, release, false);
  if (!end || crossing(samples, end.i + 1, onset, true)) return null;
  let peak = 0;
  for (let i = start.i; i < end.i; i++) peak = Math.max(peak, samples[i].value);
  return { peak, onsetS: start.t, releaseS: end.t };
}

export function practiceTarget() {
  // Training template only. It is never substituted for a missing LMU signal.
  const samples = Array.from({ length: 301 }, (_, i) => ({
    t: i / 100,
    value: 0.7 * Math.max(0, Math.min(1, (i - 50) / 35, (250 - i) / 80)),
  }));
  return {
    kind: "practice",
    key: "hold-70",
    durationS: 3,
    samples,
    ...press(samples),
  };
}

export function bestLap(analysis, startM, endM) {
  if (!analysis) return null;
  const changeS = sectionTimeChange(analysis, startM, endM);
  if (!Number.isFinite(changeS) || Math.abs(changeS) < 0.0005) return null;
  const { a, b } = analysis.summary.pair;
  return changeS > 0 ? a : b;
}

// Comparability keys deliberately contain no file names, hashes or session IDs.
// A new analysis always starts a separate history.
const analysisKeys = new WeakMap();
let serial = 0;

export function measuredTarget(analysis, selection) {
  if (!analysis || !selection) return null;
  const { startM, endM } = selection;
  // The card explicitly promises a faster reference. An old UI selection
  // cannot override today's verified comparison (including a tie or gap).
  const lapId = bestLap(analysis, startM, endM);
  if (lapId == null || (selection.lapId != null && selection.lapId !== lapId))
    return null;
  const profile = analysis.profiles[lapId];
  const channel = profile?.channels?.brake;
  if (channel?.unit !== "ratio" || channel.status === "missing") return null;
  const rows = profile.samples;
  const run = analysis.mappings[lapId].intervals.find(
    (r) => r.startM <= startM && r.endM >= endM,
  );
  if (!run) return null;
  // Restrict the search to a single continuous native run. Null distances
  // elsewhere in the profile make a global binary search unsafe.
  let first = run.start,
    last = run.end;
  while (first < last) {
    const mid = (first + last) >>> 1;
    if (rows[mid].distanceM < startM) first = mid + 1;
    else last = mid;
  }
  let on = first;
  while (
    on <= run.end &&
    rows[on].distanceM <= endM &&
    ratio(rows[on].brake) &&
    rows[on].brake < onset
  )
    on++;
  if (
    on <= run.start ||
    on > run.end ||
    rows[on].distanceM > endM ||
    !ratio(rows[on].brake) ||
    !ratio(rows[on - 1].brake) ||
    rows[on - 1].brake >= onset
  )
    return null;
  // The card may begin exactly on the first pressed sample. Preserve the
  // actual approach from the same run, stopping before any earlier press.
  let left = on - 1;
  while (
    left > run.start &&
    rows[on].timeS - rows[left - 1].timeS <= 0.5 + EPS &&
    ratio(rows[left - 1].brake) &&
    rows[left - 1].brake < onset
  )
    left--;
  let right = on;
  while (right < run.end && rows[right + 1].distanceM <= endM) right++;
  // Allow confirmation after the final released sample, never a release
  // outside the selected interval. A clipped or ambiguous press is unusable.
  const endS = rows[right].timeS;
  if (!ratio(rows[right].brake) || rows[right].brake >= release) return null;
  while (
    right < run.end &&
    rows[right + 1].timeS - endS <= 0.2 + EPS &&
    ratio(rows[right + 1].brake) &&
    rows[right + 1].brake < release
  )
    right++;
  const origin = rows[left].timeS;
  const samples = rows
    .slice(left, right + 1)
    .map((row) => ({ t: row.timeS - origin, value: row.brake }));
  const metrics = press(samples);
  if (!metrics || metrics.releaseS > endS - origin + EPS) return null;
  // Leave room for a late release without extending the measured line.
  const durationS = Math.ceil((metrics.releaseS + 0.75) * 100) / 100;
  while (samples.at(-1).t > durationS) samples.pop();
  if (!analysisKeys.has(analysis)) analysisKeys.set(analysis, ++serial);
  return {
    kind: "recorded",
    synthetic: profile.kind === "synthetic",
    key: [analysisKeys.get(analysis), lapId, startM, endM].join("/"),
    lapId,
    startM,
    endM,
    samples,
    durationS,
    ...metrics,
  };
}

// RMS of the pointwise population standard deviation. Integrate the squared
// linear differences exactly on the common time span, using every trace knot.
// Five identical pressures with different release times must not score zero.
function spreadPP(records) {
  const traces = records.map((r) => r.samples);
  const start = Math.max(...traces.map((s) => s[0].t));
  const end = Math.min(...traces.map((s) => s.at(-1).t));
  if (!(end > start)) return null;
  const knots = [...new Set(traces.flatMap((s) => s.map(time)))]
    .filter((t) => t >= start && t <= end)
    .sort((a, b) => a - b);
  function residuals(t) {
    const values = traces.map((s) => sampleAt(s, t));
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return values.map((v) => v - mean);
  }
  let area = 0,
    left = residuals(start);
  for (let i = 1; i < knots.length; i++) {
    const right = residuals(knots[i]);
    const dt = knots[i] - knots[i - 1];
    for (let j = 0; j < runs; j++) {
      const a = left[j],
        b = right[j];
      area += (dt * (a * a + a * b + b * b)) / 3;
    }
    left = right;
  }
  return 100 * Math.sqrt(area / ((end - start) * runs));
}

export function evaluateAttempt(target, samples, history = []) {
  if (
    !target ||
    !continuous(samples) ||
    samples[0].t > edgeS ||
    Math.abs(samples.at(-1).t - target.durationS) > edgeS + EPS
  )
    return {
      ok: false,
      reason: "Неполная попытка или разрыв сигнала. Повторите упражнение.",
    };
  const result = press(samples);
  if (!result)
    return {
      ok: false,
      reason:
        "Нужно одно полное нажатие. Начните с отпущенной педали и отпустите её до конца попытки.",
    };
  const record = {
    key: target.key,
    samples: samples.map(({ t, value }) => ({ t, value })),
  };
  const records = history
    .filter((r) => r.key === target.key)
    .slice(1 - runs)
    .concat(record);
  return {
    ok: true,
    ...result,
    record,
    peakDeltaPP: 100 * (result.peak - target.peak),
    releaseDeltaS: result.releaseS - target.releaseS,
    repeatabilityPP: records.length === runs ? spreadPP(records) : null,
    count: records.length,
  };
}

// Explicit simulated input. No part of this stream is used for real hardware.
export function demoSamples(target, index = 0) {
  const delay = [0.06, 0.09, 0.04, 0.08, 0.05][index % runs];
  const gain = [0.93, 1.04, 0.97, 1.02, 0.95][index % runs];
  const trace = [{ t: 0, value: 0 }];
  for (const { t, value } of target.samples) {
    if (t + delay >= target.durationS) break;
    trace.push({
      t: t + delay,
      value:
        value <= onset ? value : Math.min(1, onset + (value - onset) * gain),
    });
  }
  for (let t = trace.at(-1).t + 0.01; t < target.durationS - EPS; t += 0.01)
    trace.push({ t, value: 0 });
  trace.push({ t: target.durationS, value: 0 });
  return trace;
}
