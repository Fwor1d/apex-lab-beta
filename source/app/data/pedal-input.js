// Browser brake adapter. The exercise owns the clock. poll(timeMs) timestamps
// the actual read (Gamepad.timestamp may stop advancing while holding a pedal).
// Only status === "ready" supplies a fractional signal. Every other status
// returns null, including one mandatory disconnected poll on a hot swap.
// Storage is optional and injected by the view. Persist calibration only.
const PROFILE = "apex-pedal-brake-v1";
const MOVE = 0.045,
  REST_TOLERANCE = 0.035,
  MIN_SPAN = 0.08;
const CHOICE_MS = 40; // allow linked axes to move on adjacent reports
const clamp = (value) => Math.max(0, Math.min(1, value));
const validRaw = (n, button) =>
  Number.isFinite(n) && n >= (button ? 0 : -1) && n <= 1;
const validZone = (n) => Number.isFinite(n) && n >= 0 && n <= 0.25;
const validRange = ({ rest, full, button }) =>
  validRaw(rest, button) &&
  validRaw(full, button) &&
  Math.abs(full - rest) >= MIN_SPAN;

// A local lookup key, not a unique hardware identifier. Identical models
// cannot be distinguished by an index after a reconnect. Never store the ID.
function deviceKey(pad) {
  const text = JSON.stringify([
    pad.id,
    pad.mapping,
    pad.axes.length,
    pad.buttons?.length || 0,
  ]);
  let key = 2166136261;
  for (let i = 0; i < text.length; i++)
    key = Math.imul(key ^ text.charCodeAt(i), 16777619);
  return (key >>> 0).toString(16);
}

function savedProfile(storage) {
  try {
    const p = JSON.parse(storage?.getItem(PROFILE));
    if (
      typeof p?.device === "string" &&
      typeof p.button === "boolean" &&
      Number.isInteger(p.index) &&
      p.index >= 0 &&
      validZone(p.deadZone) &&
      validRange(p)
    )
      return p;
  } catch {
    /* Corrupt profile or storage denied. Keep live input available. */
  }
  return null;
}

function defaultRange(start, raw, button) {
  // Infer the opposite API endpoint, NEVER the peak of the first press.
  // Arbitrary startup levels can be a partially pressed pedal.
  // GamepadButton.value has defined released and pressed endpoints. In
  // particular, a trigger held on initial detection must not become inverted.
  if (button) return [0, 1];
  if (start >= 1 - REST_TOLERANCE) return [start, -1];
  if (start <= -1 + REST_TOLERANCE) return [start, 1];
  if (Math.abs(start) <= REST_TOLERANCE) {
    if (raw - start >= MOVE) return [start, 1];
    if (start - raw >= MOVE) return [start, -1];
    return [start, null];
  }
  return [null, null];
}

export function createPedalInput({
  getGamepads = () => globalThis.navigator.getGamepads(),
  storage,
  events = globalThis,
} = {}) {
  let saved = savedProfile(storage),
    selected = null,
    options = [];
  let pending = null,
    lost = false,
    disposed = false;
  const observations = new Map();

  function remember(profile) {
    saved = profile;
    try {
      if (profile) storage?.setItem(PROFILE, JSON.stringify(profile));
      else storage?.removeItem(PROFILE);
    } catch {
      /* Session-only settings if persistence is unavailable. */
    }
  }
  function apply() {
    const { device, button, index, rest, full, deadZone, canSave } = selected;
    remember(
      canSave && validRange(selected)
        ? { device, button, index, rest, full, deadZone }
        : null,
    );
  }
  function select(key) {
    const input = observations.get(key);
    if (disposed || !input) return false;
    const { device, slot, button, index, start, raw, canSave } = input;
    const [rest, full] = defaultRange(start, raw, button);
    selected = {
      key,
      device,
      slot,
      button,
      index,
      canSave,
      rest,
      full,
      deadZone: 0,
    };
    pending = null;
    apply();
    return true;
  }
  function configure({ inverted, deadZone } = {}) {
    if (!selected || disposed) return false;
    if (deadZone !== undefined && !validZone(deadZone)) return false;
    if (inverted !== undefined) {
      if (typeof inverted !== "boolean" || !validRange(selected)) return false;
      if (inverted !== selected.rest > selected.full)
        [selected.rest, selected.full] = [selected.full, selected.rest];
    }
    if (deadZone !== undefined) selected.deadZone = deadZone;
    apply();
    return true;
  }
  function calibrate(which) {
    if (!selected || disposed) return false;
    const raw = observations.get(selected.key)?.raw;
    if (!validRaw(raw, selected.button)) return false;
    if (which === "rest") {
      selected.rest = raw;
      selected.full = null;
    } else if (which === "full" && validRange({ ...selected, full: raw })) {
      selected.full = raw;
    } else return false;
    apply();
    return true;
  }
  function reset() {
    if (disposed) return;
    observations.clear();
    pending = selected = null;
    lost = false;
    remember(null);
  }
  function unplug(event) {
    const slot = event.gamepad?.index;
    if (selected && selected.slot === slot) lost = true;
    for (const [key, input] of observations)
      if (input.slot === slot) observations.delete(key);
    pending = null;
  }
  events?.addEventListener?.("gamepaddisconnected", unplug);
  function dispose() {
    disposed = true;
    events?.removeEventListener?.("gamepaddisconnected", unplug);
    selected = pending = null;
    observations.clear();
    options = [];
  }

  function scan(pads) {
    const seen = new Set();
    const counts = new Map();
    options = [];
    for (const pad of pads) {
      if (
        !pad ||
        pad.connected === false ||
        !pad.axes ||
        !Number.isInteger(pad.index)
      )
        continue;
      const slot = pad.index,
        device = deviceKey(pad);
      counts.set(device, (counts.get(device) || 0) + 1);
      for (const button of [false, true]) {
        const values = button ? pad.buttons : pad.axes;
        if (!values) continue;
        for (let index = 0; index < values.length; index++) {
          const raw = button ? values[index]?.value : values[index];
          if (!validRaw(raw, button)) continue;
          const key = slot + "-" + (button ? "b" : "a") + index;
          let input = observations.get(key);
          if (input?.device !== device) {
            input = {
              device,
              button,
              slot,
              index,
              key,
              start: raw,
              canSave: !!pad.id,
            };
            observations.set(key, input);
          }
          input.raw = raw;
          seen.add(key);
          // Digital buttons often mirror axes. Do not identify them as
          // analog brakes without an observed intermediate value.
          if (button && raw > 0 && raw < 1) input.analog = true;
          if (
            button &&
            !input.analog &&
            !(
              saved?.device === device &&
              saved.button &&
              saved.index === index
            ) &&
            selected?.key !== key
          )
            continue;
          options.push({
            key,
            raw,
            label:
              "Устройство " +
              (slot + 1) +
              (button ? " · Кнопка " : " · Ось ") +
              (index + 1),
          });
        }
      }
    }
    for (const key of observations.keys())
      if (!seen.has(key)) observations.delete(key);
    return counts;
  }

  function poll(timeMs = performance.now()) {
    function state(status, message, value = null) {
      const profile = selected && {
        key: selected.key,
        device: selected.device,
        rest: selected.rest,
        full: selected.full,
        inverted: validRange(selected) && selected.rest > selected.full,
        deadZone: selected.deadZone,
      };
      return { status, message, value, timeMs, options, profile };
    }
    if (disposed) return state("unavailable", "Считывание завершено.");
    let counts;
    try {
      counts = scan(getGamepads());
    } catch {
      observations.clear();
      options = [];
      counts = null;
    }
    if (
      lost ||
      (selected && observations.get(selected.key)?.device !== selected.device)
    ) {
      selected = pending = null;
      lost = false;
      return state(
        "disconnected",
        "Сигнал тормоза потерян. Попытка остановлена без оценки.",
      );
    }
    if (!counts || !counts.size) {
      pending = null;
      return state(
        "unavailable",
        !counts
          ? "Браузер не предоставил доступ к Gamepad API. Доступен режим DEMO."
          : "Браузер не видит педали. Нажмите тормоз или попробуйте DEMO.",
      );
    }
    if (!selected && saved && counts.get(saved.device) === 1) {
      const input = [...observations.values()].find(
        (o) =>
          o.device === saved.device &&
          o.button === saved.button &&
          o.index === saved.index,
      );
      if (input)
        selected = {
          ...saved,
          key: input.key,
          slot: input.slot,
          canSave: true,
        };
    }
    if (!selected) {
      const moving = options.filter(
        (o) => Math.abs(o.raw - observations.get(o.key).start) >= MOVE,
      );
      if (!moving.length) {
        pending = null;
        return state(
          "waiting",
          options.length
            ? "Нажми тормоз, чтобы начать"
            : "Браузер не видит аналоговую ось. Нажмите тормоз или попробуйте DEMO.",
        );
      }
      if (moving.length > 1 || (pending && pending.key !== moving[0].key)) {
        pending = { key: null };
        return state(
          "ambiguous",
          "Изменились несколько входов. Отпустите их и нажмите только тормоз или выберите ось.",
        );
      }
      pending ??= { key: moving[0].key, timeMs };
      if (timeMs - pending.timeMs < CHOICE_MS)
        return state("waiting", "Распознаём вход тормоза…");
      select(pending.key);
    }
    const raw = observations.get(selected.key).raw;
    if (!validRange(selected)) {
      return state(
        "ambiguous",
        selected.rest === null
          ? "Диапазон неизвестен. Отпустите тормоз и зафиксируйте нулевое положение."
          : "Нажмите тормоз до полного хода и зафиксируйте максимум.",
      );
    }
    const { rest, full, deadZone } = selected;
    const fraction = (raw - rest) / (full - rest);
    return state(
      "ready",
      "Тормоз распознан.",
      clamp((fraction - deadZone) / (1 - deadZone)),
    );
  }
  return { poll, select, configure, calibrate, reset, dispose };
}
