const test = require("node:test");
const assert = require("node:assert/strict");
const { calculate } = require("../app/calculator");
const { useCalculator } = require("../app/windows-calculator");
const math = calculate("Посчитай в калькуляторе 12 плюс 17", "ru");
const bounds = { x: 0, y: 0, width: 3840, height: 2160 };

function testWindow() {
  const controller = new AbortController();
  const state = {
    keys: 0,
    clicks: 0,
    targets: [],
    opened: 0,
    focused: [],
    sent: [],
    active: 5n,
  };
  const options = {
    signal: controller.signal,
    bounds,
    windows: () => state.targets,
    foreground: () => state.active,
    focus: (window) => {
      state.focused.push(window);
      state.active = window;
    },
    open: async () => {
      state.opened++;
      state.targets = [8n];
    },
    available: () => state.keys === 0 && state.clicks === 0,
    delay: async () => {
      state.wait?.();
    },
    show: async (value, opts) => {
      if (!opts.check()) return false;
      assert.deepEqual(opts.bounds, bounds);
      assert.equal(opts.signal, controller.signal);
      state.sent.push([opts.target, value.expression]);
      return true;
    },
  };
  return { state, options, controller };
}
test("a new Calculator can be activated only once, then receives the confirmed expression", async () => {
  const { state, options } = testWindow();
  assert.equal(await useCalculator(math, options), true);
  assert.deepEqual(state.focused, [8n]);
  assert.equal(state.opened, 1);
  assert.deepEqual(state.sent, [[8n, "12+17"]]);
});
test("a foreground Calculator is reused without launching, clearing or switching", async () => {
  const { state, options } = testWindow();
  state.targets = [state.active];
  assert.equal(await useCalculator(math, options), true);
  assert.equal(state.opened, 0);
  assert.deepEqual(state.focused, []);
  assert.deepEqual(state.sent, [[5n, "12+17"]]);
});
test("a follow-up expression never opens Calculator or changes foreground", async () => {
  for (const active of [false, true]) {
    const { state, options } = testWindow();
    state.targets = active ? [state.active] : [7n];
    assert.equal(
      await useCalculator({ ...math, foregroundOnly: true }, options),
      active,
    );
    assert.equal(state.opened, 0);
    assert.deepEqual(state.focused, []);
    assert.deepEqual(state.sent, active ? [[state.active, "12+17"]] : []);
  }
});
test("the Calculator splash can precede its real window without granting permission to focus anything", async () => {
  const { state, options } = testWindow();
  let splash = true;
  state.wait = () => {
    state.active = splash ? 18n : 8n;
    state.targets = splash ? [] : [8n];
    splash = false;
  };
  assert.equal(await useCalculator(math, options), true);
  assert.deepEqual(state.focused, []);
  assert.deepEqual(state.sent, [[8n, "12+17"]]);
});
test("the app window can finish loading while its splash still has focus", async () => {
  const { state, options } = testWindow();
  let ticks = 0;
  state.wait = () => {
    state.active = ++ticks < 3 ? 18n : 8n;
  };
  assert.equal(await useCalculator(math, options), true);
  assert.deepEqual(state.focused, []);
  assert.deepEqual(state.sent, [[8n, "12+17"]]);
});
test("an uncertain application launch cannot send digits or focus the wrong window", async () => {
  for (const change of [
    "input",
    "click",
    "stop",
    "another",
    "ambiguous",
    "old",
    "absent",
    "denied",
  ]) {
    const { state, options, controller } = testWindow();
    if (change === "old") state.targets = [8n];
    state.wait = () => {
      if (change === "input") state.keys++;
      if (change === "click") state.clicks++;
      if (change === "another") state.active = 7n;
      if (change === "stop") controller.abort();
      if (change === "ambiguous") state.targets = [8n, 9n];
      if (change === "absent") state.targets = [];
    };
    if (change === "denied") options.focus = () => false;
    assert.equal(await useCalculator(math, options), false, change);
    assert.deepEqual(state.focused, [], change);
    assert.deepEqual(state.sent, [], change);
  }
});
test("no Windows activity for a local answer, an unsupported operation or review-only mode", async () => {
  for (const [text, review] of [
    ["5+9", false],
    ["посчитай в калькуляторе 3/7", false],
    ["посчитай в калькуляторе 1+1", true],
  ]) {
    const { state, options } = testWindow();
    assert.equal(
      await useCalculator(calculate(text), { ...options, review }),
      false,
    );
    assert.equal(state.opened, 0);
    assert.deepEqual(state.sent, []);
  }
});
