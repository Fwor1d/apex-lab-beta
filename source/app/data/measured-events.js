// Phase 5: only the active pair's original profile samples and validated delta.
import { sectionTimeChange } from "./section-comparison.js";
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
      changeS: sectionTimeChange(analysis, startM, endM),
    });
  }
  return pairs;
}

// Rank full precision losses, keeping the largest when windows overlap.
// Touching endpoints share no elapsed time. Never split or shorten a window.
export function topLosses(episodes) {
  const ordered = episodes
    .filter(
      ({ startM, endM, changeS }) =>
        Number.isFinite(startM) &&
        Number.isFinite(endM) &&
        endM > startM &&
        Number.isFinite(changeS) &&
        changeS > 0,
    )
    .sort(
      (x, y) => y.changeS - x.changeS || x.startM - y.startM || x.endM - y.endM,
    );
  const selected = [];
  for (const episode of ordered) {
    if (
      selected.some(
        (other) => episode.startM < other.endM && other.startM < episode.endM,
      )
    )
      continue;
    selected.push(episode);
    if (selected.length === 5) break;
  }
  return selected;
}

// A comparison is immutable and replaced on pair/source changes. Sharing its
// small derived list avoids rescanning profile samples on every view switch.
const reviews = new WeakMap();
export function lossReview(analysis) {
  let review = reviews.get(analysis);
  if (!review) {
    const episodes = measuredEvents(analysis);
    const losses = topLosses(episodes);
    const timed = episodes.filter((p) => Number.isFinite(p.changeS)).length;
    review = { episodes, losses, timed };
    reviews.set(analysis, review);
  }
  return review;
}
