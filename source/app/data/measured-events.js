// Phase 5: only the active pair's original profile samples and validated delta.
import {
  brakingEpisodes,
  COACHING_POLICY,
} from "../../engine/apps/browser-telemetry/src/coaching-engine.js";

function fullThrottle(profile, episode, releaseIndex) {
  if (profile.channels.throttle?.status === "missing") return null;
  const samples = profile.samples;
  // A crossing requires two adjacent measurements. Never infer it after a dropout.
  for (let i = releaseIndex; i < samples.length; i++) {
    const p = samples[i],
      previous = samples[i - 1];
    if (p.distanceM > episode.horizonM) break;
    if (![p.throttle, previous.throttle].every(Number.isFinite)) return null;
    if (previous.throttle < 1 && p.throttle === 1) return p.distanceM;
  }
  return null;
}

function lapEvents(analysis, id) {
  const profile = analysis.profiles[id],
    mapping = analysis.mappings[id];
  if (
    !mapping.intervals.length ||
    profile.samples.length > COACHING_POLICY.maxSamples
  )
    return [];
  let releaseIndex = 0;
  const events = [];
  for (const zone of brakingEpisodes(profile, analysis.summary.policy)) {
    if (!mapping.connected(zone.startM, zone.horizonM)) continue;
    // Episodes are chronological. Advance a single pointer across the original rows.
    while (
      releaseIndex < profile.samples.length &&
      profile.samples[releaseIndex].distanceM !== zone.endM
    )
      releaseIndex++;
    if (!releaseIndex || releaseIndex >= profile.samples.length) continue;
    events.push({
      startM: zone.startM,
      endM: zone.endM,
      horizonM: zone.horizonM,
      minSpeedAtM: zone.minSpeedAtM,
      minSpeedMps: zone.minSpeedMps,
      sustainedThrottleM: zone.sustainedThrottleM,
      fullThrottleM: fullThrottle(profile, zone, releaseIndex),
    });
  }
  return events;
}

// Require a unique nearest neighbour in both directions so swapping A/B
// cannot silently assign a repeated brake application to another turn.
function nearest(zone, candidates) {
  let best = null,
    first = Infinity,
    second = Infinity;
  for (const other of candidates) {
    const distance = Math.abs(other.startM - zone.startM);
    if (distance > COACHING_POLICY.matchDistanceM) continue;
    if (distance < first) {
      second = first;
      first = distance;
      best = other;
    } else second = Math.min(second, distance);
  }
  return second - first < COACHING_POLICY.onsetDifferenceM ? null : best;
}

export function measuredEvents(analysis) {
  const { a, b } = analysis.summary.pair;
  const left = lapEvents(analysis, a),
    right = lapEvents(analysis, b);
  const pairs = [];
  for (const A of left) {
    const B = nearest(A, right);
    if (!B || nearest(B, left) !== A) continue;
    const startM = Math.min(A.startM, B.startM);
    const endM = Math.max(A.horizonM, B.horizonM);
    pairs.push({
      a: A,
      b: B,
      startM,
      endM,
      changeS: analysis.intervalDelta(startM, endM),
    });
  }
  return pairs;
}
