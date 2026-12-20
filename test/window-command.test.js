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
    ["Закрой Google Chrome", "close", "chrome"],
    ["Закрыть Гугл Хром.", "close", "chrome"],
    ["Закрой, пожалуйста, окно Хрома.", "close", "chrome"],
    ["Опен Скай Некст, закрой Гуглохром!", "close", "chrome"],
    ["Закрой приложение Хром", "close", "chrome"],
    ["Закрой калькулятор", "close", "calculator"],
    ["Закрой текущее окно", "close"],
    ["Закрой окно", "close"],
    ["Close the Google Chrome window", "close", "chrome"],
    ["close window", "close"],
    ["Покажи Калькулятор", "focus", "calculator"],
    ["Переключись на Google Chrome", "focus", "chrome"],
    ["Вернись в Хром", "focus", "chrome"],
    ["Switch to Chrome", "focus", "chrome"],
    ["Bring up Calculator", "focus", "calculator"],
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
    "Close all windows",
    "Не закрывай Хром",
    "Не закрой Хром",
    "Закрой",
    "Закрой его",
    "Закрой все окна Chrome",
    "Закрой вкладку",
    "Закрой документы",
    "Закрой окно Почта — Google Chrome",
    "Закрой Хром и удали историю",
    "Закрой chrome.exe",
    "Закрой новое окно Хрома",
    "Закрой предыдущее окно",
    "Напечатай закрой хром",
    "Close it",
    "Close previous window",
    "Show",
    "Switch to the next tab",
    "show numbers",
    "Покажи экран",
    "Вернись назад",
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
    close(id) {
      d.sent.push([id, "close"]);
      if (d.deny) return false;
      if (!d.ignore) d.list = d.list.filter((w) => w.id !== id);
      return true;
    },
    closeStatus(id, pid) {
      const current = os.snapshot(id);
      return (
        d.status ||
        (!current ? "closed" : current.pid !== pid ? "changed" : "open")
      );
    },
    focus(id) {
      d.sent.push([id, "focus"]);
      if (!d.deny && !d.ignore) d.active = id;
      return !d.deny;
    },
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
test("close targets one matching window on the shared display without keys or process termination", async () => {
  for (const active of [1, 2, null]) {
    const d = desktop();
    d.active = active;
    if (active === 1) d.list.push({ ...d.list[0], id: 8 });
    assert.equal(await d.command("close", "chrome"), "close");
    assert.deepEqual(d.sent, [[1, "close"]]);
    assert.ok(d.os.snapshot(2) && d.os.snapshot(3));
    if (active === 1) assert.ok(d.os.snapshot(8));
  }
});
test("close refuses ambiguity, unknown windows, another monitor and a changed target", async () => {
  const d = desktop();
  d.active = 2;
  d.list.push({ ...d.list[0], id: 5 });
  assert.equal(await d.command("close", "chrome"), "ambiguous");
  d.list = d.list.filter((w) => w.id === 2 || w.id === 3);
  assert.equal(await d.command("close", "chrome"), "other");
  d.list[0].app = undefined;
  assert.equal(await d.command("close"), "unsupported");
  assert.deepEqual(d.sent, []);
  for (const interfere of [
    (d) => d.control.abort(),
    (d) => (d.input = false),
    (d) => (d.active = 2),
    (d) => d.list[0].pid++,
    (d) => d.list[0].display++,
    (d) => (d.list[0].app = "edge"),
  ]) {
    const d = desktop();
    d.options.confirm = async () => {
      interfere(d);
      return true;
    };
    assert.ok(
      ["cancelled", "changed"].includes(await d.command("close", "chrome")),
    );
    assert.deepEqual(d.sent, []);
  }
});
test("declining review, a second background match or losing focus cannot redirect a close", async () => {
  const d = desktop();
  d.options.confirm = async (target) => {
    assert.equal(target.app, "chrome");
    return false;
  };
  assert.equal(await d.command("close", "chrome"), "cancelled");
  d.active = 2;
  d.options.confirm = async () => {
    d.list.push({ ...d.list[0], id: 5 });
    return true;
  };
  assert.equal(await d.command("close", "chrome"), "ambiguous");
  assert.deepEqual(d.sent, []);
});
test("a save dialog, hidden window or pending close never counts as a closed window or triggers a second request", async () => {
  for (const status of ["dialog", "hidden", "changed", "open", "denied"]) {
    const d = desktop();
    d.ignore = true;
    d.deny = status === "denied";
    d.status = status;
    assert.equal(
      await d.command("close", "chrome"),
      ["open", "denied"].includes(status) ? "unconfirmed" : status,
    );
    assert.deepEqual(d.sent, [[1, "close"]]);
  }
});
test("a close names the active window after minimize, never the remembered one", async () => {
  const d = desktop();
  await d.command("minimize");
  assert.equal(await d.command("close"), "close");
  assert.deepEqual(d.sent, [
    [1, "minimize"],
    [2, "close"],
  ]);
});
test("switching to a named window restores it if minimized and checks foreground", async () => {
  const d = desktop();
  assert.equal(await d.command("focus", "calculator"), "focus");
  assert.equal(await d.command("focus", "calculator"), "focus");
  assert.deepEqual(d.sent, [[2, "focus"]]);
  d.list[0].state = "minimized";
  assert.equal(await d.command("focus", "chrome"), "focus");
  assert.deepEqual(d.sent.at(-1), [1, "restore"]);
  d.ignore = true;
  assert.equal(await d.command("focus", "calculator"), "unconfirmed");
  assert.equal(d.sent.length, 3);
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
