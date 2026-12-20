const test = require("node:test");
const assert = require("node:assert/strict");
const { windowCommand, WindowCommands } = require("../app/window-command");
const { validate } = require("../app/commands");

test("exact requests to change a window come only from the user", () => {
  for (const [phrase, action, app] of [
    ["Сверни окно", "minimize"],
    ["Сверни активное окно.", "minimize"],
    ["Сверни, пожалуйста, Google Хром.", "minimize", "chrome"],
    ["Свернуть окно браузера.", "minimize", "browser"],
    ["Разверни окно калькулятора", "maximize", "calculator"],
    [
      "Опен Скай, разверни калькулятор на весь экран!",
      "maximize",
      "calculator",
    ],
    ["Разверни Хром на полный экран", "maximize", "chrome"],
    ["Разверни окно на весь экран", "maximize"],
    ["Разверни.", "maximize"],
    ["Сверни его", "minimize"],
    ["Разверни обратно", "restore"],
    ["Верни окно", "restore"],
    ["Восстанови предыдущее окно", "restore"],
    ["Восстанови блокнот", "restore", "notepad"],
    ["Восстанови размер окна", "restore"],
    ["Сверни Проводник", "minimize", "files"],
    ["Сверни приложение", "minimize"],
    ["Maximize the active window", "maximize"],
    ["Please minimise Chrome.", "minimize", "chrome"],
    ["restore the calculator window", "restore", "calculator"],
    ["Maximise Microsoft Edge", "maximize", "edge"],
  ]) {
    assert.deepEqual(
      windowCommand(phrase, "auto", "win32"),
      { action, app },
      phrase,
    );
    assert.equal(windowCommand(phrase, "auto", "darwin"), undefined);
    assert.equal(windowCommand(phrase, "auto", "linux"), undefined);
    assert.throws(() => validate([{ action, text: app }]));
  }
  for (const phrase of [
    "Сверни все окна",
    "Сверни браузер и нажми Enter",
    "Сверни окно браузера с почтой",
    "Сверни если сможешь",
    "Не разворачивай",
    "Напиши разверни окно",
    "Не сверни окно",
    "Сверни документы",
    "Minimize all",
    "minimize ../../windows",
    "maximize chrome.exe --flag",
    "Restore last backup",
    "close window",
    "minimize chrome and click",
    "Сверни вкладку",
    "Сверни окно и удали",
    "Сверни __proto__",
  ])
    assert.equal(windowCommand(phrase, "auto", "win32"), undefined, phrase);
});

function desktop() {
  const d = {
    active: 1,
    input: true,
    now: 0,
    sent: [],
    list: [
      {
        id: 1,
        pid: 10,
        app: "chrome",
        display: 3,
        state: "normal",
        min: true,
        max: true,
      },
      {
        id: 2,
        pid: 12,
        app: "calculator",
        display: 3,
        state: "normal",
        min: true,
        max: true,
      },
      {
        id: 3,
        pid: 15,
        app: "chrome",
        display: 4,
        state: "normal",
        min: true,
        max: true,
      },
    ],
  };
  const os = {
    foreground: () => d.active,
    display: () => 3,
    snapshot: (id) => {
      const w = d.list.find((w) => w.id === id);
      return w && { ...w };
    },
    windows: () => d.list.map((w) => ({ ...w })),
    show(id, action) {
      d.sent.push([id, action]);
      const w = d.list.find((w) => w.id === id);
      if (d.ignore) return true;
      if (d.deny) return false;
      if (action === "minimize") {
        w.state = "minimized";
        d.active = 2;
      } else {
        w.state = action === "maximize" ? "maximized" : "normal";
        d.active = id;
      }
      return true;
    },
  };
  const manager = new WindowCommands(
    () => os,
    () => d.now,
  );
  const control = new AbortController();
  const options = {
    bounds: { x: 0, y: 0, width: 960, height: 540 },
    signal: control.signal,
    safe: () => d.input,
    wait: async () => {},
  };
  return Object.assign(d, {
    command: (action, app) => manager.change({ action, app }, options),
    manager,
    control,
    os,
    options,
  });
}
test("a minimized window can be restored by handle without operating on the newly active window", async () => {
  const d = desktop();
  assert.equal(await d.command("minimize"), "minimize");
  assert.equal(await d.command("maximize"), "maximize");
  assert.equal(await d.command("maximize"), "maximize");
  assert.equal(await d.command("restore", "browser"), "restore");
  assert.deepEqual(d.sent, [
    [1, "minimize"],
    [1, "maximize"],
    [1, "restore"],
  ]);
});
test("named app selection prefers the correct active window and refuses ambiguous backgrounds or other displays", async () => {
  const d = desktop();
  d.list.push({ ...d.list[0], id: 5, pid: 42 });
  assert.equal(await d.command("maximize", "chrome"), "maximize");
  d.active = 2;
  assert.equal(await d.command("minimize", "chrome"), "ambiguous");
  d.list = d.list.filter((w) => w.id !== 1 && w.id !== 5);
  assert.equal(await d.command("minimize", "chrome"), "other");
  assert.equal(await d.command("minimize", "excel"), "missing");
  assert.deepEqual(d.sent, [[1, "maximize"]]);
});
test("an explicitly named app can be minimized from a bar that has no foreground window", async () => {
  const d = desktop();
  d.active = null;
  assert.equal(await d.command("minimize"), "missing");
  assert.equal(await d.command("minimize", "calculator"), "minimize");
  assert.equal(await d.command("restore", "calculator"), "restore");
  assert.deepEqual(d.sent, [
    [2, "minimize"],
    [2, "restore"],
  ]);
});
test("an expired or recycled minimized window cannot redirect an implicit restore to a different window", async () => {
  for (const change of [
    (d) => d.list[0].pid++,
    (d) => (d.list[0].display = 4),
    (d) => (d.now = 90001),
    (d) => d.list.shift(),
  ]) {
    const d = desktop();
    await d.command("minimize");
    change(d);
    assert.equal(await d.command("restore"), "changed");
    assert.deepEqual(d.sent, [[1, "minimize"]]);
  }
});
test("OS refusal and a missing effect are reported once, never replayed", async () => {
  for (const behavior of ["ignore", "deny"]) {
    const d = desktop();
    d[behavior] = true;
    assert.equal(await d.command("maximize", "calculator"), "unconfirmed");
    assert.deepEqual(d.sent, [[2, "maximize"]]);
  }
});
test("Stop, new typing, display changes and focus changes prevent the operation", async () => {
  for (const change of [
    (d) => d.control.abort(),
    (d) => (d.input = false),
    (d) => (d.os.display = () => 4),
    (d) => (d.active = 2),
    (d) => d.list[0].pid++,
    (d) => (d.list[0].state = "minimized"),
  ]) {
    const d = desktop();
    const snapshot = d.os.snapshot;
    let count = 0;
    d.os.snapshot = (id) => {
      if (++count === 2) change(d);
      return snapshot(id);
    };
    assert.ok(["changed", "cancelled"].includes(await d.command("maximize")));
    assert.deepEqual(d.sent, []);
  }
  const d = desktop();
  d.list[0].max = false;
  assert.equal(await d.command("maximize"), "unsupported");
  d.control.abort();
  assert.equal(await d.command("minimize"), "cancelled");
  assert.deepEqual(d.sent, []);
});
