import { sectionTimeChange } from "./section-comparison.js";

// Display windows only. The comparison grid and the underlying samples stay intact.
const cache = new WeakMap();
export function timeHeatmap(analysis) {
  if (cache.has(analysis)) return cache.get(analysis);
  const [start, end] = analysis.summary.bounds;
  const length = end - start;
  const count = Math.min(512, Math.max(1, Math.ceil(length / 50)));
  const bins = [];
  let startM = start,
    peak = 0,
    timed = 0;
  if (Number.isFinite(length) && length > 0) {
    for (let i = 1; i <= count; i++) {
      const endM = i === count ? end : start + (length * i) / count;
      const delta = sectionTimeChange(analysis, startM, endM);
      const changeS = Number.isFinite(delta) ? delta : null;
      if (changeS !== null) {
        timed++;
        peak = Math.max(peak, Math.abs(changeS));
      }
      bins.push({ startM, endM, changeS });
      startM = endM;
    }
  }
  // Right-open windows except for the common finish. Compare to the original
  // boundaries so a fractional distance cannot round into its left neighbour.
  function indexAt(d) {
    if (!bins.length || !Number.isFinite(d) || d < start || d > end) return -1;
    let lo = 0,
      hi = bins.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (d < bins[mid].endM) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
  const result = { bins, timed, peak, indexAt };
  cache.set(analysis, result);
  return result;
}

// Colour whole original links by midpoint. No synthetic vertices at window
// boundaries. Reject any link touching the interior of a missing window.
export function heatPaths(heat, lap) {
  const { bins, indexAt } = heat;
  const paths = bins.map(() => "");
  let previous = -1,
    lastBin = -1;
  for (let i = 1; i < lap.samples.length; i++) {
    if (!lap.links[i]) continue;
    const a = lap.samples[i - 1],
      b = lap.samples[i];
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) continue;
    const left = indexAt(a.distanceM),
      right = indexAt(b.distanceM);
    if (left < 0 || right < 0 || b.distanceM <= a.distanceM) continue;
    // A native link spanning a full intermediate window is too coarse.
    const last = b.distanceM === bins[right].startM ? right - 1 : right;
    if (
      last > left + 1 ||
      bins[left].changeS === null ||
      bins[last].changeS === null
    )
      continue;
    const idx =
      left === last || (a.distanceM + b.distanceM) / 2 < bins[left].endM
        ? left
        : last;
    if (idx !== lastBin || previous !== i - 1) paths[idx] += `M${a.x},${-a.y}`;
    paths[idx] += `L${b.x},${-b.y}`;
    lastBin = idx;
    previous = i;
  }
  return paths;
}
