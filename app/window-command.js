// Window state is a local, single-intent operation, never a model tool.
// Use the existing fixed list for program names. Titles and spoken paths
// cannot select windows and no keyboard shortcut is sent to another app.
const { spoken, spokenRussian, russianApp, folders } = require("./commands");
const { setTimeout: delay } = require("node:timers/promises");

const inflected = new Map([
  ["хрома", "хром"],
  ["гугл хрома", "хром"],
  ["google хрома", "хром"],
  ["браузера", "браузер"],
  ["калькулятора", "калькулятор"],
  ["блокнота", "блокнот"],
  ["проводника", "проводник"],
  ["телеграма", "телеграм"],
  ["телеграмма", "телеграм"],
  ["ворда", "ворд"],
  ["экселя", "эксель"],
  ["стима", "стим"],
  ["диспетчера задач", "диспетчер задач"],
]);
function windowCommand(input, language = "auto", platform = process.platform) {
  if (platform !== "win32" || typeof input !== "string" || input.length > 180)
    return;
  const text = spoken(input);
  let action, target;
  const english = /^(minimi[zs]e|maximi[zs]e|restore)(?: (.+))?$/.exec(text);
  if (english) {
    action = english[1].replace("ise", "ize");
    target = (english[2] || "").replace(/^the /, "");
    if (
      /^(?:(?:this|current|active|last|previous) )?(?:window|app)$|^it$/.test(
        target,
      )
    )
      target = "";
    else target = target.replace(/ (?:window|app)$/, "");
  } else if (language === "ru" || language === "auto") {
    const phrase = spokenRussian(text);
    const match =
      /^(сверни|свернуть|разверни|развернуть|восстанови|восстановить|верни)(?: (.+))?$/.exec(
        phrase,
      );
    if (!match) return;
    target = match[2] || "";
    if (
      match[1] === "верни" &&
      !/^(?:предыдущее |св[её]рнутое )?окно$|^размер окна$/.test(target)
    )
      return;
    if (match[1].startsWith("свер")) action = "minimize";
    else if (match[1].startsWith("развер") && !target.endsWith("обратно")) {
      action = "maximize";
      target = target.replace(/(?:^| )на (?:весь|полный) экран$/, "");
    } else {
      action = "restore";
      target = target.replace(/(?:^| )обратно$/, "");
      if (target === "размер окна") target = "";
    }
    if (
      /^(?:(?:это|текущее|активное|предыдущее|св[её]рнутое) )?(?:окно|приложение)$|^(?:его|е[её])$/.test(
        target,
      )
    )
      target = "";
    else target = target.replace(/^окно /, "");
    target = inflected.get(target) || target;
  } else return;
  const app = target ? russianApp(target, platform) : undefined;
  if (target && (!app || folders.includes(app))) return;
  return { action, app };
}

const same = (a, b) =>
  a &&
  b &&
  a.id === b.id &&
  a.pid === b.pid &&
  a.app === b.app &&
  a.display === b.display;
const matches = (w, app) =>
  w &&
  (app === "browser"
    ? ["chrome", "edge", "firefox", "brave"].includes(w.app)
    : w.app === app);
function reached(action, w) {
  if (action === "minimize") return w.state === "minimized";
  if (action === "maximize") return w.state === "maximized";
  return w.state === "normal";
}
class WindowCommands {
  constructor(
    load = () => require("./windows-state").native(),
    now = () => performance.now(),
  ) {
    this.load = load;
    this.now = now;
  }
  clear() {
    this.last = null;
  }
  async change({ action, app }, { bounds, safe, signal, wait = delay }) {
    const ready = () => !signal.aborted && safe();
    if (!ready()) return "cancelled";
    if (!bounds || !["minimize", "maximize", "restore"].includes(action))
      return "missing";
    const os = this.load();
    const display = os.display(bounds);
    if (!display) return "missing";
    const front = os.foreground();
    let target = front ? os.snapshot(front) : null;
    const previous = this.last;
    this.clear();
    if (!app && previous && action !== "minimize") {
      target = os.snapshot(previous.id);
      if (
        !same(target, previous) ||
        target.state !== "minimized" ||
        previous.until < this.now() ||
        previous.foreground !== front
      )
        return "changed";
    } else if (app && (!matches(target, app) || target.display !== display)) {
      const named = os.windows().filter((w) => matches(w, app));
      const here = named.filter((w) => w.display === display);
      if (!here.length) return named.length ? "other" : "missing";
      if (here.length !== 1) return "ambiguous";
      target = here[0];
    }
    if (!target) return "missing";
    if (target.display !== display) return "other";
    if (!ready()) return "cancelled";
    if (reached(action, target)) return action;
    if (
      (action === "maximize" && !target.max) ||
      (action === "minimize" && !target.min)
    )
      return "unsupported";
    // Re-read target and monitor after enumeration. No intervening await or
    // synthetic click. ShowWindowAsync queues exactly one state change.
    const current = os.snapshot(target.id);
    if (
      !same(current, target) ||
      current.state !== target.state ||
      os.display(bounds) !== display ||
      os.foreground() !== front
    )
      return "changed";
    if (!ready()) return "cancelled";
    if (!os.show(target.id, action)) return "unconfirmed";
    for (let i = 0; i < 30; i++) {
      await wait(50);
      if (!ready()) return "cancelled";
      const result = os.snapshot(target.id);
      if (!same(target, result) || os.display(bounds) !== display)
        return "changed";
      // Restoring an iconic window can legitimately restore its maximized state.
      if (
        reached(action, result) ||
        (action === "restore" &&
          target.state === "minimized" &&
          result.state === "maximized")
      ) {
        if (action === "minimize")
          this.last = {
            ...result,
            foreground: os.foreground(),
            until: this.now() + 60000,
          };
        return action;
      }
    }
    return "unconfirmed";
  }
}
function windowMessage(status, ru) {
  const messages = {
    minimize: ["Window minimized.", "Окно свёрнуто."],
    maximize: ["Window maximized.", "Окно развёрнуто."],
    restore: ["Window restored.", "Окно восстановлено."],
    missing: [
      "Select an open window or name the app.",
      "Выберите открытое окно или назовите приложение.",
    ],
    other: [
      "The window is on another display. Select that screen first.",
      "Окно на другом мониторе. Сначала выберите этот экран.",
    ],
    ambiguous: [
      "Several windows match. Select one first.",
      "Подходит несколько окон. Выберите нужное.",
    ],
    changed: [
      "The window changed. Select it and ask again.",
      "Окно изменилось. Выберите его и повторите команду.",
    ],
    unsupported: [
      "This window does not support that change.",
      "Это окно не поддерживает такое изменение.",
    ],
    unconfirmed: [
      "Windows did not confirm the change.",
      "Windows не подтвердила изменение окна.",
    ],
    cancelled: ["Action cancelled.", "Действие отменено."],
  };
  return (messages[status] || messages.unconfirmed)[ru ? 1 : 0];
}
module.exports = { windowCommand, WindowCommands, windowMessage };
