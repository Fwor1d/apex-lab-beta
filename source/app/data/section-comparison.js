// Display metrics on a single shared distance window. Never extend a partial run.

export const RISE_POLICY = Object.freeze({
  durationS: 0.3,
  gainMps: 1,
  rises: 3,
  maxFlatS: 0.1,
});

// Start at an observed transition out of a trough or plateau. A rising trace
// already in progress at the left edge does not establish an onset.
function accelerationStart(samples, minimum, first, last) {
  let start = null,
    rises = 0,
    lastRise;
  for (let i = minimum + 1; i <= last; i++) {
    const p = samples[i],
      prior = samples[i - 1];
    if (
      p.speedMps < prior.speedMps ||
      (p.speedMps === prior.speedMps &&
        start !== null &&
        p.timeS - lastRise > RISE_POLICY.maxFlatS + 1e-10)
    ) {
      start = null;
      continue;
    }
    if (p.speedMps === prior.speedMps) continue;
    if (start === null) {
      if (i - 1 === first || samples[i - 2].speedMps < prior.speedMps) continue;
      start = prior;
      rises = 0;
    }
    lastRise = p.timeS;
    rises++;
    if (
      rises >= RISE_POLICY.rises &&
      p.timeS - start.timeS >= RISE_POLICY.durationS - 1e-10 &&
      p.speedMps - start.speedMps >= RISE_POLICY.gainMps
    )
      return start.distanceM;
  }
  return null;
}

function speedMetrics(analysis, id, startM, endM) {
  const values = {
    minSpeedMps: null,
    minSpeedAtM: null,
    accelerationM: null,
    exitMps: null,
  };
  const profile = analysis.profiles[id],
    mapping = analysis.mappings[id];
  if (
    profile.channels.speedMps?.status === "missing" ||
    !mapping.connected(startM, endM)
  )
    return values;

  // Match the HUD at the shared exit; never substitute the last available sample.
  values.exitMps = analysis.sample(id, "speedMps", endM);
  const run = mapping.intervals.find(
    (r) => r.startM <= startM && r.endM >= endM,
  );
  const samples = profile.samples;
  // Search inside this continuous run only. Missing rows outside it may have null distances.
  const at = (d) => {
    let lo = run.start,
      hi = run.end;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (samples[mid].distanceM < d) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const first = at(startM);
  let last = at(endM);
  const from = samples[first].distanceM === startM ? first : first - 1;
  for (let i = from; i <= last; i++)
    if (!Number.isFinite(samples[i].speedMps)) return values;
  if (samples[last].distanceM > endM) last--;
  if (last <= first) return values;
  let minimum = first;
  for (let i = first + 1; i <= last; i++)
    if (samples[i].speedMps < samples[minimum].speedMps) minimum = i;
  values.minSpeedMps = samples[minimum].speedMps;
  values.minSpeedAtM = samples[minimum].distanceM;
  values.accelerationM = accelerationStart(samples, minimum, first, last);
  return values;
}

function validSection({ summary: { bounds } }, startM, endM) {
  return (
    Number.isFinite(startM) &&
    Number.isFinite(endM) &&
    startM < endM &&
    startM >= bounds[0] &&
    endM <= bounds[1]
  );
}

// The ranking and the card must agree even for gaps between aligned samples.
export function sectionTimeChange(analysis, startM, endM) {
  const { pair } = analysis.summary;
  if (
    !validSection(analysis, startM, endM) ||
    ![pair.a, pair.b].every((id) =>
      analysis.mappings[id].connected(startM, endM),
    )
  )
    return null;
  return analysis.intervalDelta(startM, endM);
}

export function compareSection(analysis, startM, endM) {
  if (!validSection(analysis, startM, endM)) return null;
  const { pair } = analysis.summary;
  const a = speedMetrics(analysis, pair.a, startM, endM);
  const b = speedMetrics(analysis, pair.b, startM, endM);
  return {
    startM,
    endM,
    a,
    b,
    changeS: sectionTimeChange(analysis, startM, endM),
    exitDifferenceMps: [a.exitMps, b.exitMps].every(Number.isFinite)
      ? b.exitMps - a.exitMps
      : null,
  };
}
