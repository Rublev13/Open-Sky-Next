const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { local, validate, tool } = require("../app/commands");
const { openWindowsApp, systemProgram } = require("../app/windows-apps");

test("built-in Windows programs use absolute system locations without PATH lookup", () => {
  assert.equal(
    systemProgram("calc.exe", "D:\\Windows"),
    "D:\\Windows\\System32\\calc.exe",
  );
  assert.equal(
    systemProgram("notepad.exe", "D:\\Windows"),
    "D:\\Windows\\System32\\notepad.exe",
  );
  assert.equal(
    systemProgram("explorer.exe", "D:\\Windows"),
    "D:\\Windows\\explorer.exe",
  );
  for (const name of [
    "cmd.exe",
    "chrome.exe",
    "C:\\temp\\calc.exe",
    "..\\calc.exe",
    "calc.exe /?",
  ])
    assert.throws(() => systemProgram(name), /Unsupported/);
  for (const dir of [
    "..\\Windows",
    "C:\\test\\..\\Windows",
    "\\\\server\\share",
    "D:relative",
  ])
    assert.throws(() => systemProgram("calc.exe", dir), /directory/);
});

test("only Windows advertises and accepts these installed apps", () => {
  const names =
    tool.parameters.properties.steps.items.properties.text.description
      .split(": ")[1]
      .split(", ");
  for (const [label, name] of [
    ["Microsoft Edge", "edge"],
    ["WhatsApp", "whatsapp"],
    ["Microsoft Excel", "excel"],
    ["Word", "word"],
    ["Microsoft Teams", "teams"],
    ["VS Code", "vscode"],
    ["Visual Studio Code", "vscode"],
    ["Brave Browser", "brave"],
    ["Microsoft PowerPoint", "powerpoint"],
    ["Task Manager", "taskmanager"],
    ["Telegram Desktop", "telegram"],
    ["Microsoft Paint", "paint"],
    ["Steam", "steam"],
  ]) {
    const input = "Open up my " + label + " app";
    const step = { action: "open", text: name };
    assert.deepEqual(local(input, "en", "win32"), step);
    assert.deepEqual(local("open " + name, "en", "win32"), step);
    for (const platform of ["darwin", "linux"])
      assert.equal(local("open " + name, "en", platform), undefined);
    assert.equal(names.includes(name), process.platform === "win32");
    const proposed = [{ action: "open", text: label }];
    if (process.platform === "win32")
      assert.deepEqual(validate(proposed), [step]);
    else assert.throws(() => validate(proposed), /Unsupported app/);
  }
});

test("Windows Settings and localised app names map only to existing Windows launchers", () => {
  for (const [name, id] of [
    ["Windows Settings", "settings"],
    ["Windows Calculator", "calculator"],
    ["Microsoft Calculator", "calculator"],
    ["Windows Notepad", "notepad"],
    ["Windows Explorer", "files"],
    ["Windows Security Settings", ""],
    ["Параметры Windows", "settings"],
    ["Параметры Виндовс", "settings"],
    ["Настройки Виндоус", "settings"],
    ["Окно параметров", "settings"],
    ["Окно калькулятора", "calculator"],
    ["Окно Блокнота", "notepad"],
    ["Окно Гугл Хрома", "chrome"],
    ["Новое окно Хрома", "new chrome window"],
    ["Новое окно Google Chrome", "new chrome window"],
    ["Новое окно Хрома и открой почту", ""],
    ["Окно калькулятора /?", ""],
    ["Калькулятор Windows", "calculator"],
    ["Гугл Хром", "chrome"],
    ["Калькулятор", "calculator"],
    ["Блокнот", "notepad"],
    ["Калькулятор /?", ""],
    ["ms-settings:colors", ""],
    ["Windows Settings and change colors", ""],
  ]) {
    const text = (/^[a-z]/i.test(name) ? "Open " : "Открой ") + name;
    const expected = id ? { action: "open", text: id } : undefined;
    assert.deepEqual(local(text, "auto", "win32"), expected, name);
    if (process.platform === "win32") {
      const step = { action: "open", text: name };
      if (id) assert.deepEqual(validate([step]), [expected], name);
      else assert.throws(() => validate([step]), /Unsupported app/);
    }
  }
});
test("paths, extra arguments and Store IDs cannot become launch commands", async () => {
  for (const text of [
    "word /m",
    "brave --incognito",
    "steam://run/123",
    "edge https://example.org",
    "word and type hello",
    "excel.exe",
    "C:\\Apps\\Code.exe",
    "shell:AppsFolder\\other!App",
    "whatsapp:",
    "__proto__",
  ]) {
    assert.equal(local("open " + text, "en", "win32"), undefined);
    assert.throws(
      () => validate([{ action: "click" }, { action: "open", text }]),
      /Unsupported app/,
    );
    await assert.rejects(
      openWindowsApp(text, { run: assert.fail }),
      /Unsupported app/,
    );
  }
});

const env = {
  ProgramFiles: "C:\\Program Files",
  "ProgramFiles(x86)": "C:\\Program Files (x86)",
  LOCALAPPDATA: "D:\\Profile",
  APPDATA: "D:\\Roaming",
  SystemRoot: "C:\\Windows",
  PATH: "C:\\Other",
};
function launch(file, args = []) {
  return (actual, argv, options) => {
    assert.equal(actual, file);
    assert.deepEqual(argv, args);
    assert.equal(options.shell, false);
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
}
test("a separate Chrome window always uses a blank page and no user arguments", async () => {
  const file = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  for (const phrase of [
    "Open a new Chrome window.",
    "Launch a new Google Chrome window",
    "Открой новое окно Хрома.",
    "Открой новое окно Гугл Хрома.",
    "Запусти новое окно Chrome",
  ]) {
    const step = local(phrase, "auto", "win32");
    assert.deepEqual(
      step,
      { action: "open", text: "new chrome window" },
      phrase,
    );
    await openWindowsApp(step.text, {
      env,
      exists: (p) => p === file,
      run: launch(file, ["--new-window", "about:blank"]),
    });
  }
  for (const phrase of [
    "Открой новое окно Хрома --flag",
    "Open a new Chrome window --flag",
    "Open a new Chrome window to https://example.com",
    "Не открывай новое окно Хрома",
  ]) {
    assert.equal(local(phrase, "auto", "win32"), undefined, phrase);
  }
  assert.deepEqual(
    local("Опенская некст, открой Гугл-Хром.", "auto", "win32"),
    { action: "open", text: "chrome" },
  );
  await openWindowsApp("chrome", {
    env,
    exists: (p) => p === file,
    run: launch(file),
  });
});
test("Edge, Office and VS Code use fixed executable paths with no arguments", async () => {
  for (const [name, file] of [
    [
      "edge",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ],
    [
      "word",
      "C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE",
    ],
    ["excel", "C:\\Program Files (x86)\\Microsoft Office\\Office16\\EXCEL.EXE"],
    ["vscode", "D:\\Profile\\Programs\\Microsoft VS Code\\Code.exe"],
    ["steam", "C:\\Program Files (x86)\\Steam\\steam.exe"],
    [
      "powerpoint",
      "C:\\Program Files\\Microsoft Office\\root\\Office16\\POWERPNT.EXE",
    ],
    ["taskmanager", "C:\\Windows\\System32\\Taskmgr.exe"],
    ["paint", "C:\\Windows\\System32\\mspaint.exe"],
    ["telegram", "D:\\Roaming\\Telegram Desktop\\Telegram.exe"],
    [
      "brave",
      "D:\\Profile\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    ],
  ])
    await openWindowsApp(name, {
      env,
      exists: (path) => path === file,
      run: launch(file),
    });
});

test("Store apps require registration and launch only by their fixed identifier", async () => {
  const explorer = "C:\\Windows\\explorer.exe";
  for (const [name, id] of [
    ["whatsapp", "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"],
    ["teams", "MSTeams_8wekyb3d8bbwe!MSTeams"],
  ]) {
    const exists = (path) => path === explorer;
    await openWindowsApp(name, {
      env,
      exists,
      installed: (family) => family === id.split("!")[0],
      run: launch(explorer, ["shell:AppsFolder\\" + id]),
    });
    await assert.rejects(
      openWindowsApp(name, {
        env,
        exists,
        installed: () => false,
        run: assert.fail,
      }),
      /was not found/,
    );
  }
});

test("missing files and invalid install folders never fall back to PATH", async () => {
  for (const root of [
    "",
    "relative",
    "C:relative",
    "\\\\server\\share",
    "D:\\Apps\\..",
  ]) {
    await assert.rejects(
      openWindowsApp("edge", {
        env: { ProgramFiles: root, PATH: env.PATH },
        exists: assert.fail,
        run: assert.fail,
      }),
      /was not found/,
    );
  }
  await assert.rejects(
    openWindowsApp("word", { env, exists: () => false, run: assert.fail }),
    /was not found/,
  );
});

test("launch errors omit local paths and never try another program", async () => {
  let attempts = 0;
  await assert.rejects(
    openWindowsApp("vscode", {
      env,
      exists: () => true,
      run(file) {
        attempts++;
        const child = new EventEmitter();
        queueMicrotask(() => child.emit("error", Error("spawn " + file)));
        return child;
      },
    }),
    { message: "Could not open VS Code." },
  );
  assert.equal(attempts, 1);
});

test("package lookup errors omit system details", async () => {
  await assert.rejects(
    openWindowsApp("teams", {
      env,
      installed() {
        throw Error("private installation path");
      },
      run: assert.fail,
    }),
    { message: "Could not check whether Teams is installed." },
  );
});

test(
  "Windows can query a package without starting Explorer",
  {
    skip: process.platform !== "win32",
  },
  async () => {
    // No launch root, whether or not the package is registered.
    await assert.rejects(
      openWindowsApp("whatsapp", {
        env: {},
        exists: assert.fail,
        run: assert.fail,
      }),
      /was not found/,
    );
  },
);
