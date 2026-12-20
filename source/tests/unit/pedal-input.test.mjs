import test from "node:test";
import assert from "node:assert/strict";
import { createPedalInput } from "../../app/data/pedal-input.js";

function pad(axes, index = 0, id = "mock-" + index, buttons = []) {
  return {
    id,
    index,
    axes,
    connected: true,
    buttons: buttons.map((value) => ({ value })),
    timestamp: 0,
  };
}

function memory() {
  const data = new Map();
  return {
    data,
    getItem(key) {
      return data.get(key) ?? null;
    },
    setItem(key, value) {
      data.set(key, value);
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

function rig(t, pads, storage = memory()) {
  const events = new EventTarget();
  const input = createPedalInput({ getGamepads: () => pads, storage, events });
  t.after(() => input.dispose());
  let time = 0;
  function read(dt = 20) {
    return input.poll((time += dt));
  }
  function press(index, raw, axis = 0) {
    pads[index].axes[axis] = raw;
    read();
    return read(50);
  }
  return { input, read, press, pads, storage, events };
}

const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-10);

test("fractional first press uses the API range, both directions, no peak rescaling", (t) => {
  for (const [initial, raw, value, inverted] of [
    [-1, -0.3, 0.35, false],
    [1, 0.3, 0.35, true],
    [0, 0.6, 0.6, false],
    [0, -0.6, 0.6, true],
  ]) {
    const { read, press, pads } = rig(t, [pad([initial])]);
    assert.equal(read().status, "waiting");
    const s = press(0, raw);
    assert.equal(s.status, "ready");
    assert.equal(s.profile.inverted, inverted);
    close(s.value, value);
    pads[0].axes[0] = initial;
    assert.equal(read().value, 0);
    assert.equal(read(43).timeMs, s.timeMs + 63);
  }
});

test("the single moving axis wins across devices and sparse slots; saved profile follows model, not index", (t) => {
  const { read, press, storage, pads } = rig(t, [
    pad([0]),
    null,
    pad([-1, 0], 2, "another device"),
  ]);
  read();
  pads[0].axes[0] = 0.002;
  const s = press(2, 0.2);
  assert.equal(s.profile.key, "2-a0");
  close(s.value, 0.6);
  assert.equal(storage.data.size, 1);
  const serialized = [...storage.data.values()][0];
  assert.doesNotMatch(serialized, /another device|raw|timeMs|label/);
  const other = rig(t, [pad([0.5, 0], 0, "another device")], storage);
  close(other.read().value, 0.75);
  assert.equal(other.read().profile.key, "0-a0");
  const unrelated = rig(t, [pad([0.5, 0], 0, "different device")], storage);
  assert.equal(unrelated.read().status, "waiting");
  other.input.reset();
  assert.equal(storage.data.size, 0);
  assert.equal(other.read().status, "waiting");
});

test("two moving inputs remain ambiguous until released or explicitly selected; never blend devices", (t) => {
  const { input, read, pads } = rig(t, [pad([-1]), pad([1], 1)]);
  read();
  pads[0].axes[0] = -0.2;
  assert.equal(read().status, "waiting");
  pads[1].axes[0] = -0.5;
  const both = read();
  assert.equal(both.status, "ambiguous");
  assert.equal(both.value, null);
  assert.equal(read(200).status, "ambiguous");
  pads[0].axes[0] = -1;
  assert.equal(read().status, "ambiguous");
  assert.equal(input.select("unknown"), false);
  assert.ok(input.select(both.options[1].key));
  assert.equal(read().value, 0.75);
  pads[0].axes[0] = 1;
  assert.equal(read().value, 0.75);
});

test("linked axes can be retried without a wizard", (t) => {
  const { read, press, pads } = rig(t, [pad([-1, 1])]);
  read();
  pads[0].axes = [0, 0];
  assert.equal(read().status, "ambiguous");
  pads[0].axes = [-1, 1];
  assert.equal(read().status, "waiting");
  close(press(0, 0.6, 1).value, 0.2);
});

test("unknown startup position requires explicit range, valid span and dead zone", (t) => {
  const { input, read, press, pads, storage } = rig(t, [pad([0.38])]);
  assert.equal(input.configure({ inverted: true }), false);
  assert.equal(input.calibrate("rest"), false);
  read();
  const untrusted = press(0, 0.2);
  assert.equal(untrusted.status, "ambiguous");
  assert.equal(untrusted.value, null);
  assert.equal(input.calibrate("full"), false);
  assert.equal(storage.data.size, 0);
  pads[0].axes[0] = 0.8;
  read();
  assert.ok(input.calibrate("rest"));
  assert.equal(input.calibrate("full"), false);
  pads[0].axes[0] = 0.79;
  assert.equal(read().status, "ambiguous");
  assert.equal(input.calibrate("full"), false);
  pads[0].axes[0] = -0.2;
  read();
  assert.ok(input.calibrate("full"));
  assert.equal(read().profile.inverted, true);
  assert.equal(read().value, 1);
  assert.ok(input.configure({ deadZone: 0.1 }));
  assert.equal(input.configure({ deadZone: 1 }), false);
  assert.equal(input.configure({ deadZone: NaN }), false);
  close(press(0, 0.76).value, 0);
  close(press(0, 0.25).value, 0.5);
  assert.ok(input.configure({ inverted: false }));
  close(press(0, 0.8).value, 1);
  close(press(0, -0.2).value, 0);
  const restored = rig(t, [pad([0.35])], storage);
  const s = restored.read();
  assert.equal(s.profile.inverted, false);
  assert.equal(s.profile.deadZone, 0.1);
  close(s.value, 0.5);
});

test("dropouts break the signal before a profile may resume, even after an immediate reconnect", (t) => {
  const { read, press, pads, events } = rig(t, [pad([-1])]);
  read();
  assert.equal(press(0, 0).status, "ready");
  pads[0].connected = false;
  assert.equal(read().status, "disconnected");
  assert.equal(read().value, null);
  pads[0] = pad([-1]);
  assert.equal(read().value, 0);
  events.dispatchEvent(
    Object.assign(new Event("gamepaddisconnected"), { gamepad: pads[0] }),
  );
  const cut = read();
  assert.equal(cut.status, "disconnected");
  assert.equal(cut.value, null);
  assert.equal(read().status, "ready");
  pads[0].axes[0] = NaN;
  assert.equal(read().status, "disconnected");
  assert.equal(read().value, null);
  pads[0].axes[0] = 0;
  assert.equal(read().value, 0.5);
  pads[0] = pad([0], 0, "replacement");
  assert.equal(read().status, "disconnected");
  assert.equal(read().status, "waiting");
  pads.length = 0;
  assert.equal(read().status, "unavailable");
});

test("analog buttons can supply braking; digital buttons alone cannot identify an analog brake", (t) => {
  const { read, pads } = rig(t, [pad([], 0, "controller", [0, 0])]);
  read();
  pads[0].buttons[0].value = 1;
  assert.equal(read(100).value, null);
  pads[0].buttons[1].value = 0.62;
  read();
  assert.equal(read(70).value, 0.62);
  pads[0].buttons[1].value = 1;
  assert.equal(read().value, 1);
  pads[0].buttons[1].value = 0;
  assert.equal(read().value, 0);
});

test("storage failures, denied API and empty hardware never invent readings", (t) => {
  const deny = () => {
    throw Error("denied");
  };
  const blocked = createPedalInput({
    getGamepads: deny,
    storage: { getItem: deny },
  });
  assert.equal(blocked.poll(10).status, "unavailable");
  blocked.dispose();
  const { read, press, input } = rig(t, [pad([-1])], {
    getItem: () => "bad json",
    setItem: deny,
    removeItem: deny,
  });
  read();
  assert.equal(press(0, 0).value, 0.5);
  input.reset();
  input.dispose();
  assert.equal(read().value, null);
});

test("same model on two ports never auto-restores an ambiguous profile", (t) => {
  const prior = rig(t, [pad([-1], 0, "twins")]);
  prior.read();
  const first = prior.press(0, -0.5);
  const next = rig(
    t,
    [pad([0], 0, "twins"), pad([0], 1, "twins")],
    prior.storage,
  );
  const idle = next.read();
  assert.equal(idle.status, "waiting");
  assert.equal(idle.profile, null);
  const chosen = next.press(1, 0.3);
  assert.equal(chosen.profile.device, first.profile.device);
  assert.notEqual(chosen.profile.key, first.profile.key);
  assert.equal(chosen.value, 0.3);
});

test("held analog button on arrival does not invert the release or learn a partial peak", (t) => {
  const { read, pads } = rig(t, [pad([], 0, "test", [1])]);
  read();
  pads[0].buttons[0].value = 0.35;
  read();
  const partial = read(50);
  assert.equal(partial.profile.inverted, false);
  assert.equal(partial.value, 0.35);
  pads[0].buttons[0].value = 0;
  assert.equal(read().value, 0);
});

test("an API error in the middle of a hold interrupts scoring, requiring a new attempt", (t) => {
  let available = true;
  const device = pad([-1]);
  const input = createPedalInput({
    getGamepads: () => {
      if (!available) throw Error("not available");
      return [device];
    },
  });
  t.after(() => input.dispose());
  input.poll(0);
  device.axes[0] = 0.5;
  input.poll(1);
  assert.equal(input.poll(50).value, 0.75);
  available = false;
  const cut = input.poll(60);
  assert.equal(cut.status, "disconnected");
  assert.equal(cut.value, null);
  assert.equal(input.poll(90).status, "unavailable");
  available = true;
  assert.equal(input.poll(130).value, 0.75);
});
