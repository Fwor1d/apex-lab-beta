// Prefer the current A as reference. Without a legal pair, open the
// importer's lap details, never an unrelated pair or a synthetic lap.
export function analyzeRaceLap(store, key) {
  const { source, state } = store;
  const { laps, mode } = source.descriptor;
  const lap = laps.find((item) => String(item.id) === String(key));
  if (!lap || !store.inspectLap(lap.id)) return null;
  const eligible = (id) => source.eligibleForPair?.(id) ?? source.available(id);
  const ref = [state.a, state.b, ...laps.map((l) => l.id)].find(
    (id) => id != null && id !== lap.id && eligible(id),
  );
  state.playing = false;
  if (eligible(lap.id) && ref != null) {
    if (mode === "demo") state.loaded = true;
    if (
      (state.a === ref && state.b === lap.id) ||
      store.selectPair(ref, lap.id, source.descriptor.id)
    ) {
      state.mode = "overview";
      return "telemetry";
    }
  }
  return "sessions";
}
