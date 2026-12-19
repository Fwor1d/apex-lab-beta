import { sectionTimeChange } from "./section-comparison.js";

// Only a single fully enclosing, measured pair can be offered from a graph or heat window.
export function enclosingEpisode(episodes, startM, endM) {
  if (!Number.isFinite(startM) || !Number.isFinite(endM) || endM <= startM)
    return null;
  let found = null;
  for (const episode of episodes) {
    if (episode.startM <= startM && endM <= episode.endM) {
      if (found) return null;
      found = episode;
    }
  }
  return found;
}

function difference(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) ? b - a : null;
}

// Cut at the farther of two observed positions. Both laps have passed the
// landmark here. This choice is symmetric and never assumes a fixed order
// between brake release, minimum speed and sustained acceleration.
function timeParts(analysis, episode, section) {
  if (!Number.isFinite(section.changeS)) return [];
  const { startM, endM, a, b } = section;
  const cuts = new Map();
  function add(event, left, right) {
    if (
      ![left, right].every((d) => Number.isFinite(d) && startM < d && d < endM)
    )
      return;
    const at = Math.max(left, right);
    if (!cuts.has(at)) cuts.set(at, []);
    cuts.get(at).push(event);
  }
  add("release", episode.a.endM, episode.b.endM);
  add("minimum", a.minSpeedAtM, b.minSpeedAtM);
  add("acceleration", a.accelerationM, b.accelerationM);
  if (!cuts.size) return [];
  cuts.set(endM, ["exit"]);
  const parts = [];
  let from = startM;
  for (const [to, events] of [...cuts].sort(([x], [y]) => x - y)) {
    const changeS = sectionTimeChange(analysis, from, to);
    if (!Number.isFinite(changeS)) return [];
    parts.push({ startM: from, endM: to, changeS, events });
    from = to;
  }
  return parts;
}

export function cornerReview(analysis, episode, section) {
  if (
    !episode?.a ||
    !episode.b ||
    !section ||
    episode.startM !== section.startM ||
    episode.endM !== section.endM
  )
    return null;
  const { a, b } = section;
  return {
    differences: {
      startM: difference(episode.a.startM, episode.b.startM),
      endM: difference(episode.a.endM, episode.b.endM),
      minSpeedAtM: difference(a.minSpeedAtM, b.minSpeedAtM),
      minSpeedMps: difference(a.minSpeedMps, b.minSpeedMps),
      accelerationM: difference(a.accelerationM, b.accelerationM),
      sustainedThrottleM: difference(
        episode.a.sustainedThrottleM,
        episode.b.sustainedThrottleM,
      ),
      fullThrottleM: difference(
        episode.a.fullThrottleM,
        episode.b.fullThrottleM,
      ),
    },
    parts: timeParts(analysis, episode, section),
  };
}
