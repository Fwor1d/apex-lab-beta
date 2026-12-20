import { sectionClock, replayFrame } from "./section-replay.js";
import { assertDataSource } from "./data-source.js";
// One canonical object. The R5.2 writable facade translates legacy field names.
// Cursor is an exact distance seek OR elapsed B time, never two clocks.
export function createAppStore(initialSource) {
  let source = assertDataSource(initialSource),
    revision = 0,
    queued = false;
  const listeners = new Set(),
    views = new Set(),
    sourceListeners = new Set();
  const eligible = (id) => source.eligibleForPair?.(id) ?? source.available(id);
  const initialLaps = source.descriptor.laps.filter((l) => eligible(l.id));
  const data = {
    route: "dashboard",
    loaded: false,
    a: initialLaps[0]?.id ?? null,
    b: initialLaps[1]?.id ?? null,
    analysisStatus: {
      phase: "unavailable",
      message: "Выберите допустимую пару.",
    },
    spatialStatus: {
      phase: "idle",
      message: "Откройте карту для проверки координат.",
    },
    nativeCamera: null,
    // UI preferences and section bounds only, scoped to the current pair.
    nativeReview: {},
    replay: null,
    pedalTarget: null,
    selectedLapId: null,
    importStatus: {
      phase: "idle",
      stage: null,
      message: "",
      fraction: null,
      error: null,
    },
    mode: "overview",
    range: [0, source.descriptor.lengthM ?? 0],
    channel: "speed",
    signals: ["speed", "brake", "throttle", "steering", "delta"],
    series: { a: true, b: true },
    playback: {
      anchor: "b",
      cursor: { basis: "distance", value: null },
      playing: false,
      rate: 1,
    },
    zoom: 1,
    panX: 0,
    panY: 0,
    sector: "all",
    segmentId: null,
    focus: false,
    drawer: false,
    atlasSelection: null,
    referenceOpen: false,
    lab: {
      entry: 195,
      target: 80,
      deceleration: 8,
      reaction: 0.2,
      brakeStart: 30,
      line: 0,
    },
    advanced: "Strategy",
    filter: "all",
    generation: 0,
  };
  data.playback.cursor.value = source.available(data.b)
    ? Math.min(2050, source.descriptor.lengthM ?? 0)
    : null;
  const notify = () => {
    revision++;
    if (!queued) {
      queued = true;
      queueMicrotask(() => {
        queued = false;
        // The views already read state through the facade. Replaying a long
        // session must not clone the full lap inventory for each frame.
        for (const fn of [...views]) fn();
        for (const fn of [...listeners]) fn(snapshot());
      });
    }
  };
  const distance = () =>
    data.playback.cursor.value === null
      ? null
      : data.playback.cursor.basis === "distance"
        ? data.playback.cursor.value
        : source.distanceAtTime(data.b, data.playback.cursor.value);
  const time = () =>
    data.playback.cursor.value === null
      ? null
      : data.playback.cursor.basis === "time"
        ? data.playback.cursor.value
        : source.timeAt(data.b, data.playback.cursor.value);
  const snapshot = () =>
    structuredClone({
      ...data,
      playback: { ...data.playback, timeS: time() },
      cursorM: distance(),
      source: source.descriptor,
      pair:
        data.a !== null &&
        data.b !== null &&
        data.a !== data.b &&
        eligible(data.a) &&
        eligible(data.b)
          ? { sessionId: source.descriptor.id, a: data.a, b: data.b }
          : null,
      revision,
    });
  function seekReplay(elapsedS, clock = data.replay) {
    const frame = replayFrame(source.analysis, clock, elapsedS);
    if (!frame) return false;
    data.replay = frame;
    data.playback.cursor = { basis: "distance", value: frame.bM };
    if (frame.elapsedS === frame.durationS) data.playback.playing = false;
    notify();
    return true;
  }
  function stopReplay() {
    if (!data.replay) return;
    data.playback.playing = false;
    data.replay = null;
    notify();
  }
  function seekDuringReplay(distanceM) {
    const r = data.replay;
    if (!r) return false;
    if (distanceM < r.startM || distanceM > r.endM) {
      stopReplay();
      return false;
    }
    return seekReplay(source.timeAt(data.b, distanceM) - r.bStartS);
  }
  const seekDistance = (d) => {
    if (!Number.isFinite(d) || source.descriptor.lengthM === null) return false;
    const bounded =
      source.descriptor.mode === "real"
        ? d
        : Math.max(0, Math.min(source.descriptor.lengthM, d));
    if (source.timeAt(data.b, bounded) === null) return false;
    if (seekDuringReplay(bounded)) return true;
    data.playback.cursor = { basis: "distance", value: bounded };
    notify();
    return true;
  };
  const seekTime = (t) => {
    const duration = source.duration(data.b);
    if (!Number.isFinite(t) || duration === null) return false;
    const bounded =
      source.descriptor.mode === "real"
        ? t
        : Math.max(0, Math.min(duration, t));
    if (source.distanceAtTime(data.b, bounded) === null) return false;
    if (data.replay && seekDuringReplay(source.distanceAtTime(data.b, bounded)))
      return true;
    data.playback.cursor = { basis: "time", value: bounded };
    notify();
    return true;
  };
  function clearAnalysis() {
    data.selectedEvent = null;
    data.trainingContext = null;
    data.trainingAnalysis = null;
  }
  let spatialGeneration = 0;
  function invalidateSpatial() {
    spatialGeneration++;
    source.clearTrajectory?.();
    data.spatialStatus = {
      phase: "idle",
      message: "Откройте карту для проверки координат.",
    };
    data.nativeCamera = null;
    data.nativeReview = {};
    data.replay = null;
    data.pedalTarget = null;
  }
  async function loadTrajectory(retry = false) {
    if (
      source.descriptor.mode !== "real" ||
      !source.analysis ||
      !source.requestTrajectory
    )
      return false;
    if (data.spatialStatus.phase === "pending") return false;
    if (!retry && source.trajectory) return true;
    if (retry) source.clearTrajectory();
    const active = source,
      analysis = source.analysis,
      generation = ++spatialGeneration;
    data.spatialStatus = {
      phase: "pending",
      message: "Проверяем записанные координаты A/B…",
    };
    notify();
    const current = () =>
      source === active &&
      source.analysis === analysis &&
      spatialGeneration === generation;
    try {
      const summary = await active.requestTrajectory();
      if (!current()) return false;
      data.spatialStatus = summary ?? {
        phase: "unavailable",
        message: "Для этой пары нет доступных координат.",
      };
      for (const fn of sourceListeners) fn(source.descriptor);
      notify();
      return !!summary?.bounds;
    } catch {
      if (!current()) return false;
      source.clearTrajectory();
      data.spatialStatus = {
        phase: "failed",
        message:
          "Не удалось подготовить карту. Повторите проверку; графики остаются доступны.",
      };
      notify();
      return false;
    }
  }
  async function analyzePair() {
    if (source.descriptor.mode !== "real" || !source.comparePair) return false;
    const activeSource = source,
      generation = ++data.generation,
      a = data.a,
      b = data.b;
    invalidateSpatial();
    source.clearAnalysis?.();
    data.playback.playing = false;
    data.playback.cursor = { basis: "distance", value: null };
    data.range = [null, null];
    if (a === b || ![a, b].every(eligible)) {
      data.analysisStatus = {
        phase: "unavailable",
        message: "В записи нет двух кругов для допустимой пары.",
      };
      notify();
      return false;
    }
    data.analysisStatus = {
      phase: "pending",
      message: "Существующий Worker готовит профили и сравнение…",
    };
    notify();
    const current = () =>
      source === activeSource && data.generation === generation;
    try {
      const summary = await activeSource.comparePair(a, b);
      if (!current()) return false;
      if (!summary) {
        data.analysisStatus = {
          phase: "unavailable",
          message: "Сравнение этой пары недоступно.",
        };
        notify();
        return false;
      }
      data.analysisStatus = summary;
      data.range = [...summary.bounds];
      data.playback.cursor = {
        basis: "distance",
        value: summary.mapping.startM,
      };
      for (const fn of sourceListeners) fn(source.descriptor);
      notify();
      return true;
    } catch {
      if (!current()) return false;
      source.clearAnalysis?.();
      data.analysisStatus = {
        phase: "failed",
        message:
          "Не удалось сравнить круги. Повторите анализ; при завершении Worker откройте запись заново.",
      };
      notify();
      return false;
    }
  }
  const pair = (a, b, sessionId = source.descriptor.id) => {
    if (
      sessionId !== source.descriptor.id ||
      a === b ||
      ![a, b].every(eligible)
    )
      return false;
    const d = distance();
    if (source.descriptor.mode === "real") source.clearAnalysis?.();
    data.a = a;
    data.b = b;
    data.generation++;
    data.playback.playing = false;
    data.playback.cursor = {
      basis: "distance",
      value: source.available(b) ? (d ?? 0) : null,
    };
    clearAnalysis();
    notify();
    void analyzePair();
    return true;
  };
  function initializeSource(loaded = false) {
    data.generation++;
    invalidateSpatial();
    data.loaded = loaded;
    data.atlasSelection = null;
    data.referenceOpen = false;
    data.playback.playing = false;
    data.playback.cursor = { basis: "time", value: null };
    data.a = data.b = null;
    data.selectedLapId = loaded
      ? (source.descriptor.laps[0]?.id ?? null)
      : null;
    data.range =
      source.descriptor.lengthM === null
        ? [null, null]
        : [0, source.descriptor.lengthM];
    source.clearAnalysis?.();
    data.analysisStatus = {
      phase: "unavailable",
      message: "Выберите допустимую пару.",
    };
    data.camera = null;
    data.eventCache = null;
    data.segmentId = null;
    data.sector = "all";
    clearAnalysis();
    const laps = source.descriptor.laps.filter((l) => eligible(l.id));
    if (laps.length >= 2) {
      data.a = laps[0].id;
      data.b = laps[1].id;
    }
    data.playback.cursor = { basis: "time", value: source.timeAt(data.b, 0) };
    for (const fn of sourceListeners) fn(source.descriptor);
    notify();
    if (loaded) void analyzePair();
  }
  const cache = new WeakMap(),
    rawByProxy = new WeakMap();
  function view(target, root = false) {
    if (Object.isFrozen(target)) return target;
    if (cache.has(target)) return cache.get(target);
    const proxy = new Proxy(target, {
      get(o, k) {
        if (root && k === "cursorM") return distance();
        if (root && ["playing", "rate"].includes(k)) return o.playback[k];
        if (root && k === "source") return source.descriptor;
        if (
          root &&
          ["importStatus", "analysisStatus", "spatialStatus"].includes(k)
        )
          return Object.freeze({ ...o[k] });
        if (root && k === "playback")
          return Object.freeze({
            ...data.playback,
            cursor: Object.freeze({ ...data.playback.cursor }),
            timeS: time(),
          });
        const v = Reflect.get(o, k);
        return v && typeof v === "object" ? view(v) : v;
      },
      set(o, k, v) {
        if (root && k === "cursorM") {
          seekDistance(v);
          return true;
        }
        if (root && k === "playing") {
          if (
            v &&
            data.replay &&
            data.replay.elapsedS === data.replay.durationS
          )
            seekReplay(0);
          o.playback.playing =
            !!v && o.loaded && source.available(o.b) && time() !== null;
          notify();
          return true;
        }
        if (root && k === "rate") {
          if ([0.5, 1, 2, 4].includes(v)) {
            o.playback.rate = v;
            notify();
          }
          return true;
        }
        if (root && ["a", "b"].includes(k)) {
          pair(k === "a" ? v : o.a, k === "b" ? v : o.b);
          return true;
        }
        if (
          root &&
          [
            "playback",
            "source",
            "generation",
            "importStatus",
            "selectedLapId",
            "replay",
            "analysisStatus",
            "spatialStatus",
          ].includes(k)
        )
          throw new TypeError("Use store commands for " + k);
        v = rawByProxy.get(v) ?? v;
        if (Object.is(o[k], v)) return true;
        o[k] = v;
        notify();
        return true;
      },
      deleteProperty(o, k) {
        if (
          root &&
          [
            "a",
            "b",
            "playback",
            "source",
            "generation",
            "cursorM",
            "playing",
            "rate",
            "importStatus",
            "selectedLapId",
            "replay",
            "analysisStatus",
            "spatialStatus",
          ].includes(k)
        )
          throw new TypeError("Cannot delete canonical state: " + k);
        if (k in o) {
          delete o[k];
          notify();
        }
        return true;
      },
    });
    cache.set(target, proxy);
    rawByProxy.set(proxy, target);
    return proxy;
  }
  const state = view(data, true);
  return {
    state,
    snapshot,
    get source() {
      return source;
    },
    seekDistance,
    seekTime,
    startReplay(startM, endM) {
      const clock = sectionClock(source.analysis, startM, endM);
      if (!clock) return false;
      this.setAnalysisRange(startM, endM);
      data.playback.playing = false;
      data.series = { a: true, b: true };
      data.nativeReview.fitPending = true;
      return seekReplay(0, clock);
    },
    seekReplay: (elapsedS) => seekReplay(elapsedS),
    stopReplay,
    selectPair: pair,
    analyzePair,
    loadTrajectory,
    cancelTrajectory() {
      spatialGeneration++;
      source.clearTrajectory?.();
      data.spatialStatus = {
        phase: "cancelled",
        message: "Подготовка карты отменена. Сравнение кругов сохранено.",
      };
      notify();
    },
    cancelAnalysis() {
      invalidateSpatial();
      data.generation++;
      source.clearAnalysis?.();
      data.playback.playing = false;
      data.playback.cursor = { basis: "distance", value: null };
      data.analysisStatus = {
        phase: "unavailable",
        message: "Сравнение отменено. Импортированная сессия сохранена.",
      };
      notify();
    },
    setAnalysisRange(start, end) {
      const bounds = data.analysisStatus.bounds;
      if (!bounds || !Number.isFinite(start) || !Number.isFinite(end))
        return false;
      start = Math.max(bounds[0], start);
      end = Math.min(bounds[1], end);
      if (end <= start) return false;
      const review = data.nativeReview;
      const changed = start !== data.range[0] || end !== data.range[1];
      if (changed) {
        delete review.deltaPart;
        stopReplay();
      }
      if (
        changed &&
        (review.cardOpen || review.selection) &&
        (review.selection?.startM !== start || review.selection?.endM !== end)
      ) {
        review.selection = { startM: start, endM: end, ranked: false };
        review.pedalsOpen = false;
        review.fitPending = false;
      }
      data.range = [start, end];
      notify();
      return true;
    },
    inspectLap(id) {
      if (!source.descriptor.laps.some((l) => l.id === id)) return false;
      data.selectedLapId = id;
      notify();
      return true;
    },
    setImportStatus(status) {
      const transitions = {
        idle: ["idle", "validating", "cancelled"],
        validating: ["validating", "importing", "failed", "cancelled", "idle"],
        importing: [
          "validating",
          "importing",
          "ready",
          "partial",
          "failed",
          "cancelled",
          "idle",
        ],
        ready: ["validating", "cancelled", "idle"],
        partial: ["validating", "cancelled", "idle"],
        failed: ["validating", "cancelled", "idle"],
        cancelled: ["validating", "cancelled", "idle"],
      };
      if (!transitions[data.importStatus.phase].includes(status.phase))
        throw new TypeError("Invalid import transition");
      data.importStatus = Object.freeze({
        ...status,
        error: status.error ? Object.freeze({ ...status.error }) : null,
      });
      notify();
    },
    advance(dt) {
      if (
        !data.loaded ||
        !data.playback.playing ||
        !Number.isFinite(dt) ||
        dt < 0
      )
        return false;
      if (data.replay) {
        const next = Math.min(
          data.replay.durationS,
          data.replay.elapsedS + Math.min(0.1, dt) * data.playback.rate,
        );
        if (seekReplay(next)) return true;
        state.playing = false;
        return false;
      }
      const current = time(),
        end = source.playbackLimit
          ? source.playbackLimit(data.b, current)
          : source.duration(data.b);
      if (end === null || current === null) {
        state.playing = false;
        return false;
      }
      const next = Math.min(
        end,
        current + Math.min(0.1, dt) * data.playback.rate,
      );
      if (!seekTime(next)) {
        state.playing = false;
        return false;
      }
      if (next >= end) data.playback.playing = false;
      return true;
    },
    setSource(next) {
      next = assertDataSource(next);
      source.dispose();
      source = next;
      initializeSource();
    },
    refreshSource() {
      initializeSource();
    },
    commitImportedSource() {
      if (
        source.descriptor.mode !== "real" ||
        !source.descriptor.id ||
        !["validating", "importing"].includes(data.importStatus.phase)
      )
        throw new TypeError("No imported session");
      initializeSource(true);
    },
    subscribeView(fn) {
      views.add(fn);
      return () => views.delete(fn);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    subscribeSource(fn) {
      sourceListeners.add(fn);
      return () => sourceListeners.delete(fn);
    },
  };
}
