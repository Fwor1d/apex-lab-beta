// Only the active measured pair can define a replay. Time origins are
// per-lap; the elapsed interval is shared, not rescaled to match exits.
export function sectionClock(analysis, startM, endM) {
  if (!analysis || ![startM, endM].every(Number.isFinite) || endM <= startM)
    return null;
  const { a, b } = analysis.summary.pair;
  const clock = { startM, endM };
  for (const [role, id] of [
    ["a", a],
    ["b", b],
  ]) {
    const map = analysis.mappings[id];
    if (!map?.connected(startM, endM)) return null;
    const from = map.timeAt(startM),
      to = map.timeAt(endM);
    if (![from, to].every(Number.isFinite) || to <= from) return null;
    clock[role + "StartS"] = from;
    clock[role + "DurationS"] = to - from;
  }
  clock.durationS = Math.max(clock.aDurationS, clock.bDurationS);
  return clock;
}

export function replayFrame(analysis, clock, elapsedS) {
  if (
    !clock ||
    !analysis ||
    !Number.isFinite(elapsedS) ||
    elapsedS < 0 ||
    elapsedS > clock.durationS
  )
    return null;
  const frame = { ...clock, elapsedS };
  for (const role of ["a", "b"]) {
    const id = analysis.summary.pair[role];
    const done = elapsedS >= clock[role + "DurationS"];
    const d = done
      ? clock.endM
      : elapsedS === 0
        ? clock.startM
        : analysis.mappings[id].distanceAt(clock[role + "StartS"] + elapsedS);
    if (!Number.isFinite(d)) return null;
    frame[role + "M"] = d;
    frame[role + "Done"] = done;
  }
  return Object.freeze(frame);
}
