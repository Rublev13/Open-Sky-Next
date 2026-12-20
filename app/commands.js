const { quickCommand } = require("./languages");
const { shortcut } = require("./shortcuts");
const { windowsApps } = require("./windows-apps");
const folders = ["desktop", "downloads", "documents", "pictures", "videos"];
const programs = {
  calendar: ["Calendar", "outlookcal:"],
  mail: ["Mail", "mailto:"],
  calculator: ["Calculator", "calc.exe"],
  notes: ["Notes", "notepad.exe"],
  files: ["Finder", "explorer.exe"],
  browser: ["Safari", "https://www.google.com"],
  settings: ["System Settings", "ms-settings:"],
  music: ["Music", "spotify:"],
  camera: ["Photo Booth", "microsoft.windows.camera:"],
  spotify: ["Spotify", "spotify:"],
  chrome: ["Google Chrome", "chrome.exe"],
  slack: ["Slack", "slack:"],
  textedit: ["TextEdit", "notepad.exe"],
  notepad: ["TextEdit", "notepad.exe"],
};
const appNames = [...Object.keys(programs), ...folders];
if (process.platform === "win32")
  appNames.push(...windowsApps.filter((name) => !appNames.includes(name)));
// Names models often use for the same programs.
const aliases = {
  safari: "browser",
  "web browser": "browser",
  "default browser": "browser",
  "google chrome": "chrome",
  "brave browser": "brave",
  "mozilla firefox": "firefox",
  "microsoft edge": "edge",
  "microsoft word": "word",
  "microsoft excel": "excel",
  "microsoft teams": "teams",
  "task manager": "taskmanager",
  "microsoft paint": "paint",
  "power point": "powerpoint",
  "microsoft powerpoint": "powerpoint",
  "telegram desktop": "telegram",
  "visual studio code": "vscode",
  "vs code": "vscode",
  finder: "files",
  "file explorer": "files",
  "system settings": "settings",
  "system preferences": "settings",
  "photo booth": "camera",
  "apple music": "music",
};
const windowsAliases = new Map([
  ["windows settings", "settings"],
  ["windows calculator", "calculator"],
  ["окно калькулятора", "calculator"],
  ["окно блокнота", "notepad"],
  ["окно проводника", "files"],
  ["new google chrome window", "new chrome window"],
  ["a new chrome window", "new chrome window"],
  ["a new google chrome window", "new chrome window"],
  ["microsoft calculator", "calculator"],
  ["windows notepad", "notepad"],
  ["windows explorer", "files"],
  ["windows task manager", "taskmanager"],
  ["параметры", "settings"],
  ["окно параметров", "settings"],
  ["окно настроек", "settings"],
  ["настройки системы", "settings"],
]);
// "Chrome", "Google Chrome.app" and "Safari" mean listed programs.
function appName(text, platform = process.platform) {
  const name = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\.app$/, "");
  if (platform === "win32") {
    if (windowsAliases.has(name)) return windowsAliases.get(name);
    const chrome =
      /^(новое )?окно (?:(?:гугл|google)[ -]?)?(?:хрома?|chrome)$/.exec(name);
    if (chrome) return chrome[1] ? "new chrome window" : "chrome";
    const system =
      /^(параметры|настройки|калькулятор|блокнот|проводник) (?:windows|виндовс|виндоус|винды)$/.exec(
        name,
      );
    if (system)
      return windowsAliases.get(system[1]) || russianApps.get(system[1]);
  }
  return Object.hasOwn(aliases, name) ? aliases[name] : name;
}
// Every desktop driver accepts these chords.
const chordPattern =
  "(?:(?:primary|ctrl|alt|shift|meta)\\s*\\+\\s*){0,4}(?:[a-z0-9,./=[\\]-]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown)";
const chordOnly = new RegExp("^" + chordPattern + "$", "i");
const windowsFunction =
  /^(?:(?:primary|ctrl|alt|shift|meta)\+){0,4}f(?:[1-9]|1\d|2[0-4])$/i;
function validChord(chord, platform = process.platform) {
  return (
    chordOnly.test(chord) ||
    (platform === "win32" && windowsFunction.test(chord))
  );
}
// Models and people spell the same keys many ways. Map every alias onto a
// canonical chord the drivers and chordPattern already accept.
const aliasKeys = {
  control: "ctrl",
  ctl: "ctrl",
  cmd: "primary",
  command: "primary",
  win: "meta",
  windows: "meta",
  super: "meta",
  os: "meta",
  gui: "meta",
  option: "alt",
  opt: "alt",
  return: "enter",
  cr: "enter",
  esc: "escape",
  del: "delete",
  bs: "backspace",
  spacebar: "space",
  "space bar": "space",
  arrowup: "up",
  arrow_up: "up",
  "arrow up": "up",
  arrowdown: "down",
  arrow_down: "down",
  "arrow down": "down",
  arrowleft: "left",
  arrow_left: "left",
  "arrow left": "left",
  arrowright: "right",
  arrow_right: "right",
  "arrow right": "right",
  pgup: "pageup",
  page_up: "pageup",
  "page up": "pageup",
  prior: "pageup",
  pgdn: "pagedown",
  page_down: "pagedown",
  "page down": "pagedown",
  next: "pagedown",
  equal: "=",
  equals: "=",
  minus: "-",
  dash: "-",
  hyphen: "-",
  comma: ",",
  period: ".",
  dot: ".",
  slash: "/",
  forwardslash: "/",
  bracketleft: "[",
  leftbracket: "[",
  bracketright: "]",
  rightbracket: "]",
};
// Empty components stay in the result so chordOnly and the drivers reject
// "+delete", "ctrl++a" and "ctrl+enter+" instead of dropping them. A literal
// plus stays unsupported: unshifted "=" types "=" on a US layout.
function normalizeShortcut(value) {
  return value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*\+\s*/g, "+")
    .split("+")
    .map((part) => (Object.hasOwn(aliasKeys, part) ? aliasKeys[part] : part))
    .join("+");
}

// Workflows also accept these prefixes but their values are case-sensitive.
function withoutCommandPrefix(input) {
  return input
    .replace(/^(?:hey,?\s+)?open\s*sky(?:\s+next)?,?\s+/i, "")
    .replace(/^(?:please,?\s+)?(?:can|could)\s+you\s+/i, "")
    .replace(/^please,?\s+/i, "");
}
function spoken(input) {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\s+/g, " ");
  return withoutCommandPrefix(text).replace(/,? please$/, "");
}
// A user's explicit limit applies across all tool calls in this turn. It
// only narrows what a model may do. It never grants access to the desktop.
const unconfirmedClick =
  "I clicked once. I couldn’t confirm a change on the screen.";
const checkClick = "I clicked once. Please check the result on screen.";
const clickReview =
  "The single click was already sent. Verify the result in the latest image and answer in text only. No more desktop actions, including moving the pointer. If the result is unclear, say so.";
const skippedMove = "The pointer was not moved. " + clickReview;
// Some models try to move away from a button to check its colour. Refuse
// that one request without executing it or granting any other tool rights.
function verificationMove(steps) {
  return (
    steps.length === 1 &&
    steps[0].action === "move" &&
    (steps[0].effect === undefined || steps[0].effect === "none")
  );
}
function singleClickLimit(input) {
  if (typeof input !== "string") return;
  const first = spoken(input)
    .split(/[.!?]\s+/u)[0]
    .replace(/^пожалуйста,?\s+/u, "");
  const requested =
    /^(?:(?:только\s+)?один раз\s+)?(?:нажми(?:те)?|кликни(?:те)?|щёлкни(?:те)?|щелкни(?:те)?)(?:\s|$)/u.test(
      first,
    ) && /(?:^|\s)один раз(?:\s|,|$)/u.test(first);
  if (
    !requested &&
    !/^(?:single[- ]click|click\b.*\bonce\b|click\b.*\bone time\b)/u.test(first)
  )
    return;
  let clicked = false;
  return (steps) => {
    const actions = steps.filter((s) => s.action !== "wait");
    if (!actions.length) return;
    if (
      clicked ||
      actions.length !== 1 ||
      actions[0].action !== "click" ||
      !Number.isFinite(actions[0].x) ||
      !Number.isFinite(actions[0].y)
    )
      throw Error("Paused · You requested only one click.");
    clicked = true;
  };
}
const chineseCommands = (language = "auto") =>
  ["auto", "zh", "zh-Hans", "zh-Hant"].includes(language);
const arrows = { 左: "left", 右: "right", 上: "up", 下: "down" };

// Map full phrases to the same guarded operations as their English names.
// Only launchers with fixed, known paths can be used without the model.
const russianKeys = new Map([
  ["открой новую вкладку", "new tab"],
  ["новая вкладка", "new tab"],
  ["следующая вкладка", "next tab"],
  ["предыдущая вкладка", "previous tab"],
  ["переключись на следующую вкладку", "next tab"],
  ["переключись на предыдущую вкладку", "previous tab"],
  ["открой адресную строку", "address bar"],
  ["найди на странице", "find on page"],
  ["выдели всё", "select all"],
  ["выдели все", "select all"],
  ["скопируй выделенный текст", "copy selected text"],
  ["вернись назад", "go back"],
]);
const russianApps = new Map([
  ["калькулятор", "calculator"],
  ["calculator", "calculator"],
  ["хром", "chrome"],
  ["chrome", "chrome"],
  ["гуглхром", "chrome"],
  ["гуглохром", "chrome"],
  ["гугло хром", "chrome"],
  ["googlechrome", "chrome"],
  ["диспетчер задач", "taskmanager"],
  ["мой компьютер", "files"],
  ["этот компьютер", "files"],
  ["загрузки", "downloads"],
  ["документы", "documents"],
  ["рабочий стол", "desktop"],
  ["изображения", "pictures"],
  ["видео", "videos"],
  ["телеграм", "telegram"],
  ["телеграмм", "telegram"],
  ["телегу", "telegram"],
  ["ватсап", "whatsapp"],
  ["ватсапп", "whatsapp"],
  ["вотсап", "whatsapp"],
  ["тимс", "teams"],
  ["слэк", "slack"],
  ["слак", "slack"],
  ["паинт", "paint"],
  ["пэйнт", "paint"],
  ["пейнт", "paint"],
  ["пауэрпоинт", "powerpoint"],
  ["пауэр поинт", "powerpoint"],
  ["спотифай", "spotify"],
  ["календарь", "calendar"],
  ["камеру", "camera"],
  ["почту", "mail"],
  ["браузер", "browser"],
  ["проводник", "files"],
  ["блокнот", "notepad"],
  ["настройки", "settings"],
  ["настройки windows", "settings"],
  ["стим", "steam"],
  ["steam", "steam"],
  ["брейв", "brave"],
  ["brave", "brave"],
  ["фаерфокс", "firefox"],
  ["файрфокс", "firefox"],
  ["файерфокс", "firefox"],
  ["firefox", "firefox"],
  ["эдж", "edge"],
  ["edge", "edge"],
  ["microsoft edge", "edge"],
  ["эксель", "excel"],
  ["эксел", "excel"],
  ["эксэл", "excel"],
  ["excel", "excel"],
  ["ворд", "word"],
  ["word", "word"],
  ["vs code", "vscode"],
  ["vs код", "vscode"],
  ["ви эс код", "vscode"],
  ["виэс код", "vscode"],
  ["виэскод", "vscode"],
  ["visual studio код", "vscode"],
  ["вижуал студио код", "vscode"],
  ["вишуал студио код", "vscode"],
  ["визуал студио код", "vscode"],
  ["visual studio code", "vscode"],
]);
function spokenRussian(text) {
  return text
    .replace(
      /^(?:(?:опен ?скай|опэн ?скай|оупен ?скай)(?: некст)?|опенская некст),? /u,
      "",
    )
    .replace(/^пожалуйста,? /, "")
    .replace(/,? пожалуйста$/, "")
    .replace(
      /^((?:открой|открыть|запусти|запустить|сверни|свернуть|разверни|развернуть|восстанови|восстановить|закрой|закрыть|покажи|переключись)),? (?:мне,? )?(?:пожалуйста,? )?(?:мне,? )?/,
      "$1 ",
    );
}
function russianApp(raw, platform) {
  const name = raw
    .replace(/^(?:программу|приложение) /, "")
    .replace(/^(?:«([^«»]+)»|"([^"]+)")$/, "$1$2")
    .replace(/^(?:браузер )?(?:(?:google|гугл)[ -])?(?=хром$|chrome$)/, "")
    .replace(
      /^(?:майкрософт|microsoft) (?=ворд$|word$|экс(?:ел|эл)ь?$|excel$|эдж$|edge$|пауэр ?поинт$|powerpoint$|тимс$|teams$)/,
      "",
    );
  const folder = name.startsWith("папку ");
  const key = folder
    ? name.slice(6).replace(/^(?:«([^«»]+)»|"([^"]+)")$/, "$1$2")
    : name;
  const app = russianApps.get(key) || appName(key, platform);
  if (folders.includes(app)) return app;
  if (
    !folder &&
    (Object.hasOwn(programs, app) ||
      (platform === "win32" && windowsApps.includes(app)))
  )
    return app;
}
function russianCommand(text, platform) {
  text = spokenRussian(text);
  if (russianKeys.has(text)) return shortcut(russianKeys.get(text), platform);
  if (/^(?:сделай|скопируй) (?:скриншот|снимок экрана)$/.test(text))
    return shortcut("take a screenshot", platform);
  const scroll = /^(?:прокрути|пролистай|листай)( немного)? (вниз|вверх)$/.exec(
    text,
  );
  if (scroll)
    return shortcut(
      "scroll " +
        (scroll[2] === "вверх" ? "up" : "down") +
        (scroll[1] ? " a little" : ""),
      platform,
    );
  const open = /^(?:открой|запусти|открыть|запустить) (.+)$/.exec(text);
  const app = open && russianApp(open[1], platform);
  if (app) return { action: "open", text: app };
}

function local(input, language, platform = process.platform) {
  const typed = /^type ([\s\S]+)$/i.exec(input.trimStart());
  if (typed && typed[1].trim()) return { action: "type", text: typed[1] };
  const label = /^label ([\s\S]+)$/i.exec(input.trim());
  if (label) return { action: "label", text: label[1], x: 500, y: 400 };
  if (chineseCommands(language)) {
    if (
      /^(?:打开|打開|开启|開啟) *(?:Google +)?Chrome[。！.!]?$/i.test(
        input.trim(),
      )
    )
      return { action: "open", text: "chrome" };
    const arrow = /^按下?向([左右上下])[键鍵][。！.!]?$/.exec(input.trim());
    if (arrow) return { action: "press", text: arrows[arrow[1]] };
  }
  const text = spoken(input);
  // Speech recognition can switch alphabets in the middle of a product name.
  // Only an entire, affirmative launch request qualifies. Never pass any
  // of the spoken words on as arguments or as an executable path.
  if (!language || language === "auto" || language === "ru") {
    const request = russianCommand(text, platform);
    if (request) return request;
  }
  const pl =
    (!language || language === "auto" || language === "pl") &&
    /^(?:otw[oó]rz|uruchom) (.+)$/.exec(text);
  const target = pl?.[1];
  if (target) {
    if (/^now[ąa] (?:kart[ęe]|zakładk[ęe])$/u.test(target))
      return shortcut("new tab", platform);
    if (target === "kalkulator") return { action: "open", text: "calculator" };
    if (target === "firefox" && platform === "win32")
      return { action: "open", text: "firefox" };
    if (["chrome", "google chrome", "хром"].includes(target))
      return { action: "open", text: "chrome" };
    if (target === "notatnik") return { action: "open", text: "notepad" };
  }
  // "Open up Safari", "open the calculator app" and "open my pictures folder".
  const open =
    /^(?:open|launch|start) (?:up )?(?:(?:my|the) )?([a-z ]+?)(?: (app|folder))?$/.exec(
      text,
    );
  if (open) {
    const name = appName(open[1], platform);
    const kind = open[2];
    if (
      (kind !== "app" && folders.includes(name)) ||
      (kind !== "folder" &&
        (Object.hasOwn(programs, name) ||
          (platform === "win32" && windowsApps.includes(name))))
    )
      return { action: "open", text: name };
  }
  const step = shortcut(text, platform);
  if (step) return step;
  // Keep punctuation keys (press primary+.) intact and accept key aliases.
  // Normalize and validate each candidate in order: the raw text, then
  // prefixes stripped with the literal period kept, then the spoken form.
  // An invalid candidate falls through, so negations and added actions that
  // merely contain "press ..." stay rejected.
  const key = /^press ([\s\S]+)$/i;
  const spaced = input.trim().replace(/\s+/g, " ");
  for (const candidate of [input.trim(), withoutCommandPrefix(spaced), text]) {
    const chord = key.exec(candidate);
    if (!chord) continue;
    // Speech often omits the plus signs. Only split leading modifiers,
    // leaving names like "page down" and the model's grammar intact.
    let press = normalizeShortcut(chord[1]);
    if (!press.includes("+") && press.includes(" ")) {
      const words = press.split(" ");
      const modifiers = [];
      while (modifiers.length < 4 && words.length > 1) {
        const key = normalizeShortcut(words[0]);
        if (!/^(primary|ctrl|alt|shift|meta)$/.test(key)) break;
        modifiers.push(key);
        words.shift();
      }
      press = [...modifiers, normalizeShortcut(words.join(" "))].join("+");
    }
    if (validChord(press, platform)) return { action: "press", text: press };
  }
  if (text === "click") return { action: "click" };
  const record = /^record (\d+)(?: seconds?)?$/.exec(text);
  if (record) return { action: "record", seconds: +record[1] };
  return quickCommand(input, language);
}

// Only exact, single navigation commands and a local screenshot can bypass a ChatGPT turn.
function navigation(step) {
  return (
    step?.action === "scroll" ||
    step?.action === "copy_region" ||
    step?.action === "open" ||
    (step?.action === "press" &&
      /^(?:primary\+[0-9tfl=-]|ctrl\+(?:shift\+)?tab|pageup|pagedown|left|right|up|down)$/.test(
        step.text,
      ))
  );
}

// Resolve a short follow-up only after a successful local scroll. Never infer
// clicks, target coordinates, or a direction from a model's previous actions.
class LocalCommands {
  constructor(now = () => performance.now()) {
    this.now = now;
  }
  reset() {
    this.previous = null;
  }
  match(input, language) {
    const step = this.peek(input, language);
    this.reset();
    return step;
  }
  // The same answer, without using up the follow-up.
  peek(input, language = "auto") {
    const { previous } = this;
    if (
      previous &&
      this.now() - previous.at < 15000 &&
      (/^(?:a little more|a bit more|scroll a little more)$/.test(
        spoken(input),
      ) ||
        (chineseCommands(language) &&
          /^(?:再滚动一点|再滾動一點|再捲動一點)[。！？.!?]?$/.test(
            input.trim(),
          )))
    )
      return { action: "scroll", dy: previous.direction * 200 };
    return local(input, language);
  }
  completed(step) {
    if (step.action === "scroll" && step.dy)
      this.previous = { at: this.now(), direction: Math.sign(step.dy) };
  }
}
const actions = [
  "open",
  "move",
  "click",
  "double_click",
  "right_click",
  "scroll",
  "press",
  "type",
  "label",
  "box",
  "line",
  "copy_region",
  "record",
  "wait",
];
const { effects } = require("./controls/cost");
const number = { type: "number", minimum: 0, maximum: 1000 };
const maxSteps = 8;
const maxScroll = 3000;
const scrollCorrection =
  "No actions ran in this batch. Use one scroll with integer dy from -3000 to 3000. Inspect the new screen before clicking or typing. Do not repeat previous actions.";
const tool = {
  type: "function",
  name: "desktop",
  description: `Perform 1–${maxSteps} ordered actions per call, including waits. All positions and dimensions use 0 to 1000 on each axis. Inspect the new screen before the next batch.`,
  parameters: {
    type: "object",
    required: ["steps"],
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: maxSteps,
        items: {
          type: "object",
          required: ["action", "effect"],
          properties: {
            action: { type: "string", enum: actions },
            x: number,
            y: number,
            w: number,
            h: number,
            text: {
              type: "string",
              description:
                "Literal typing, label, shortcut or app name: " +
                appNames.join(", "),
            },
            dy: {
              type: "integer",
              minimum: -maxScroll,
              maximum: maxScroll,
              description:
                "Scroll amount, an integer from -3000 to 3000. Positive scrolls down, negative scrolls up. Inspect the new screen before scrolling further.",
            },
            seconds: {
              type: "number",
              description: "Recording length, 1–15 seconds",
            },
            effect: {
              type: "string",
              enum: effects,
              description:
                "What this step itself causes. pay: buys, books or orders. delete: removes anything. send: sends, posts, publishes or shares. move: moves or renames files. run: runs a command. agree: accepts terms, installs or grants access. Otherwise none. Open Sky Next asks the person first.",
            },
          },
        },
      },
    },
  },
};
// A model sometimes returns a whole page height or quotes a decimal. Keep
// the strict validator for user commands, workflows and the CLI. Never
// change scroll distance underneath a click or any other planned input.
function normalizeModelScroll(steps, limit = maxScroll) {
  if (!Array.isArray(steps) || steps.length > maxSteps) return steps;
  const inputs = steps.filter((s) => s?.action !== "wait");
  if (inputs.length !== 1 || inputs[0]?.action !== "scroll") return steps;
  const scroll = inputs[0];
  let value = scroll.dy;
  if (
    typeof value === "string" &&
    value.length <= 48 &&
    /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim())
  )
    value = Number(value);
  if (!Number.isFinite(value)) return steps;
  const amount = Math.min(limit, Math.round(Math.abs(value)));
  const dy = amount && value < 0 ? -amount : amount;
  if (dy === scroll.dy) return steps;
  return steps.map((s) => (s === scroll ? { ...s, dy } : s));
}
function modelSteps(steps) {
  return validate(normalizeModelScroll(steps));
}
function validate(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps)
    throw Error(`Expected 1–${maxSteps} actions`);
  for (const s of steps) {
    if (!s || !actions.includes(s.action)) throw Error("Unsupported action");
    const { action: a, x, y, w, h } = s;
    if (
      ["open", "type", "press", "label"].includes(a) &&
      (typeof s.text !== "string" || !s.text || s.text.length > 5000)
    )
      throw Error("Invalid text");
    if (a === "open") {
      // Some providers use the localised label in open.text. Resolve only
      // the same fixed app names we allow for a direct user command.
      const name =
        process.platform === "win32"
          ? russianApp(
              s.text.trim().toLowerCase().replace(/\s+/g, " "),
              "win32",
            )
          : appName(s.text);
      if (!appNames.includes(name)) throw Error("Unsupported app");
      s.text = name;
    }
    if (a === "press") {
      s.text = normalizeShortcut(s.text);
      if (!validChord(s.text)) throw Error("Unsupported shortcut");
    }
    if (
      a === "scroll" &&
      (!Number.isInteger(s.dy) || Math.abs(s.dy) > maxScroll)
    )
      throw Error("Invalid scroll amount");
    if (
      a === "record" &&
      (!Number.isInteger(s.seconds) || s.seconds < 1 || s.seconds > 15)
    )
      throw Error("Record 1–15 seconds");
    if (
      ["move", "label", "line", "box", "copy_region"].includes(a) ||
      x != null ||
      y != null
    ) {
      if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000))
        throw Error("Invalid position");
    }
    if (
      ["box", "line", "copy_region"].includes(a) &&
      (![w, h].every((n) => Number.isFinite(n) && n > 0) ||
        x + w > 1000 ||
        y + h > 1000)
    )
      throw Error("Invalid region");
  }
  return steps;
}
module.exports = {
  chineseCommands,
  spokenRussian,
  russianApp,
  spoken,
  singleClickLimit,
  unconfirmedClick,
  checkClick,
  clickReview,
  skippedMove,
  verificationMove,
  withoutCommandPrefix,
  local,
  navigation,
  normalizeShortcut,
  LocalCommands,
  programs,
  folders,
  validate,
  normalizeModelScroll,
  modelSteps,
  scrollCorrection,
  tool,
  maxSteps,
};
