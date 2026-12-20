// A closed list of human commands. A saved phrase may select an ID here.
// No saved text is ever used as a step, URL, argument or key combination.
const { local, spoken, spokenRussian } = require("./commands");
const { windowCommand } = require("./window-command");
const { screenCommand } = require("./screen-command");
const { numberCommand } = require("./controls/numbers");
const { calculate } = require("./calculator");
const { stopPhrase } = require("./voice-turn");
const { isWorkflow } = require("./workflows");

const apps = [
  ["chrome", "Google Chrome", "Google Chrome"],
  ["calculator", "Calculator", "Калькулятор"],
  ["notepad", "Notepad", "Блокнот"],
  ["files", "File Explorer", "Проводник"],
  ["browser", "browser", "браузер"],
  ["settings", "System Settings", "настройки Windows"],
  ["camera", "Camera", "камеру"],
  ["spotify", "Spotify", "Spotify"],
  ["slack", "Slack", "Slack"],
  ["mail", "Mail", "почту", "open"],
  ["calendar", "Calendar", "календарь", "open"],
  ["edge", "Microsoft Edge", "Microsoft Edge", "win"],
  ["firefox", "Firefox", "Firefox", "win"],
  ["brave", "Brave", "Brave", "win"],
  ["paint", "Paint", "Paint", "win"],
  ["telegram", "Telegram", "Telegram", "win"],
  ["whatsapp", "WhatsApp", "WhatsApp", "win"],
  ["teams", "Microsoft Teams", "Microsoft Teams", "win"],
  ["steam", "Steam", "Steam", "win"],
  ["word", "Microsoft Word", "Word", "win"],
  ["excel", "Microsoft Excel", "Excel", "win"],
  ["powerpoint", "PowerPoint", "PowerPoint", "win"],
  ["vscode", "VS Code", "VS Code", "win"],
  ["taskmanager", "Task Manager", "Диспетчер задач", "win"],
];
const appLabel = (app) => apps.find(([id]) => id === app)?.[1];
const folders = [
  ["downloads", "Downloads", "Загрузки"],
  ["documents", "Documents", "Документы"],
  ["pictures", "Pictures", "Изображения"],
  ["videos", "Videos", "Видео"],
  ["desktop", "Desktop", "Рабочий стол"],
];
const resize = [
  ["minimize", "Minimize", "Сверни"],
  ["maximize", "Maximize", "Разверни"],
  ["restore", "Restore", "Восстанови"],
  ["focus", "Switch to", "Переключись на"],
  ["close", "Close", "Закрой"],
];
const screens = [
  ["main", "main", "основной"],
  ["secondary", "secondary", "дополнительный"],
  ["left", "left", "левый"],
  ["right", "right", "правый"],
  ["top", "top", "верхний"],
  ["bottom", "bottom", "нижний"],
  ["uhd", "4K", "4К"],
  ["fullhd", "Full HD", "Full HD"],
  ["first", "first", "первый"],
  ["second", "second", "второй"],
  ["third", "third", "третий"],
  ["fourth", "fourth", "четвёртый"],
];
const groups = {
  apps: ["Applications", "Программы"],
  folders: ["Folders", "Папки"],
  window: ["Active window", "Активное окно"],
  tabs: ["Browser tabs", "Вкладки браузера"],
  web: ["Browser", "Браузер"],
  page: ["Page navigation", "Навигация по странице"],
  text: ["Text and documents", "Текст и документы"],
  keys: ["Keyboard navigation", "Навигация с клавиатуры"],
  screens: ["Displays", "Мониторы"],
  tools: ["Screen tools", "Инструменты экрана"],
  media: ["Sound and media", "Звук и мультимедиа"],
};
// The extra spellings are complete sentences, never substring patterns.
const keys = [
  [
    "tabs",
    "new",
    "primary+t",
    "Open a new tab|New tab|Open new tab",
    "Открой новую вкладку|Новая вкладка|Создай вкладку|Открыть новую вкладку|Создай новую вкладку",
  ],
  [
    "tabs",
    "close",
    "primary+w",
    "Close tab|Close current tab|Close the current tab|Close this tab|Close the tab",
    "Закрой вкладку|Закрой текущую вкладку|Закрыть вкладку|Закрой эту вкладку|Закрой активную вкладку",
    "browser",
  ],
  [
    "tabs",
    "reopen",
    "primary+shift+t",
    "Reopen closed tab|Reopen the last tab|Restore closed tab|Reopen last closed tab",
    "Восстанови закрытую вкладку|Верни закрытую вкладку|Верни вкладку|Открой закрытую вкладку|Восстанови последнюю вкладку|Верни последнюю закрытую вкладку",
  ],
  [
    "tabs",
    "next",
    "ctrl+tab",
    "Next tab|Switch to the next tab|Go to next tab",
    "Следующая вкладка|Переключись на следующую вкладку|Перейди на следующую вкладку|Открой следующую вкладку|Вкладка вправо",
  ],
  [
    "tabs",
    "previous",
    "ctrl+shift+tab",
    "Previous tab|Switch to the previous tab|Go to previous tab",
    "Предыдущая вкладка|Переключись на предыдущую вкладку|Перейди на предыдущую вкладку|Открой предыдущую вкладку|Вкладка влево",
  ],
  [
    "tabs",
    "last",
    "primary+9",
    "Last tab|Switch to the last tab|Go to last tab|Tab 9",
    "Последняя вкладка|Переключись на последнюю вкладку|Перейди на последнюю вкладку|Вкладка 9|Вкладка девять",
  ],
  [
    "web",
    "address",
    "primary+l",
    "Address bar|Focus the address bar|Select the address bar",
    "Открой адресную строку|Адресная строка|Выдели адрес|Выдели адресную строку|Перейди в адресную строку",
  ],
  [
    "web",
    "refresh",
    "primary+r",
    "Refresh page|Reload page|Reload the page|Refresh this page|Refresh the page",
    "Обнови страницу|Перезагрузи страницу|Обнови вкладку|Обновить страницу|Перезагрузи вкладку|Обнови сайт",
    "browser",
  ],
  [
    "web",
    "history",
    ["primary+y", "primary+h"],
    "Show browser history|Open browser history|Show history",
    "Покажи историю браузера|Открой историю браузера|Покажи историю посещений|Открой историю посещений",
    "browser",
  ],
  [
    "web",
    "downloads",
    ["primary+shift+j", "primary+j"],
    "Show browser downloads|Open browser downloads|Download manager",
    "Покажи загрузки браузера|Открой загрузки браузера|Менеджер загрузок|Открой список загрузок",
    "browser",
  ],
  [
    "web",
    "bookmark",
    "primary+d",
    "Bookmark this page|Add bookmark|Bookmark current tab",
    "Добавь страницу в закладки|Добавь в закладки|Добавь сайт в закладки|Добавь вкладку в закладки",
    "browser",
  ],
  [
    "web",
    "back",
    ["primary+[", "alt+left"],
    "Go back|Previous page",
    "Вернись назад|На предыдущую страницу|Перейди назад|Назад в браузере",
  ],
  [
    "web",
    "forward",
    ["primary+]", "alt+right"],
    "Go forward|Next page",
    "Перейди вперёд|Вперёд в браузере|На следующую страницу",
  ],
  [
    "page",
    "find",
    "primary+f",
    "Find on page|Find on this page|Search this page",
    "Найди на странице|Поиск на странице|Открой поиск на странице|Открой поиск в документе",
  ],
  [
    "page",
    "larger",
    "primary+=",
    "Zoom in",
    "Увеличь масштаб|Приблизь страницу|Увеличить масштаб|Увеличь страницу",
  ],
  [
    "page",
    "smaller",
    "primary+-",
    "Zoom out",
    "Уменьши масштаб|Отдали страницу|Уменьшить масштаб|Уменьши страницу",
  ],
  [
    "page",
    "reset",
    "primary+0",
    "Reset zoom|Actual size",
    "Сбрось масштаб|Масштаб сто процентов|Масштаб 100%|Масштаб — 100%|Верни исходный масштаб|Восстанови масштаб|Обычный масштаб",
  ],
  [
    "page",
    "up",
    "pageup",
    "Page up",
    "Страница вверх|На страницу вверх|Листай на страницу вверх",
  ],
  [
    "page",
    "down",
    "pagedown",
    "Page down",
    "Страница вниз|На страницу вниз|Листай на страницу вниз",
  ],
  [
    "page",
    "top",
    ["primary+up", "ctrl+home"],
    "Scroll to the top|Go to top",
    "В начало страницы|Прокрути в начало|Прокрути до начала|Перейди в начало документа|В самый верх",
  ],
  [
    "page",
    "bottom",
    ["primary+down", "ctrl+end"],
    "Scroll to the bottom|Go to bottom",
    "В конец страницы|Прокрути в конец|Прокрути до конца|Перейди в конец документа|В самый низ",
  ],
  [
    "text",
    "all",
    "primary+a",
    "Select all",
    "Выдели всё|Выдели весь текст|Выделить всё",
  ],
  [
    "text",
    "copy",
    "primary+c",
    "Copy selection|Copy selected text|Copy the selection",
    "Скопируй выделенный текст|Скопируй выделенное|Скопируй текст|Скопируй",
  ],
  [
    "text",
    "paste",
    "primary+v",
    "Paste from clipboard|Paste text",
    "Вставь из буфера обмена|Вставь текст|Вставь из буфера|Вставь скопированное",
    "document",
  ],
  [
    "text",
    "undo",
    "primary+z",
    "Undo last edit|Undo typing",
    "Отмени последнее действие|Отмени изменение|Отмени ввод|Отмени последнее изменение",
    "document",
  ],
  [
    "text",
    "redo",
    ["primary+shift+z", "primary+y"],
    "Redo last edit|Redo typing",
    "Повтори последнее изменение|Верни последнее изменение|Верни отменённое действие",
    "document",
  ],
  [
    "text",
    "save",
    "primary+s",
    "Save document|Save the document|Save file",
    "Сохрани документ|Сохрани файл|Сохранить документ|Сохрани изменения",
    "document",
  ],
  [
    "text",
    "bold",
    "primary+b",
    "Bold the selection|Bold selected text",
    "Сделай жирным|Жирный шрифт|Выдели жирным|Сделай текст жирным",
  ],
  [
    "text",
    "italic",
    "primary+i",
    "Italicize the selection|Italicize selected text",
    "Выдели курсивом|Сделай курсивом|Курсив|Сделай текст курсивом",
  ],
  [
    "text",
    "underline",
    "primary+u",
    "Underline the selection|Underline selected text",
    "Подчеркни выделенное|Подчеркни текст|Подчеркни выделенный текст|Подчеркни выделенные",
  ],
  [
    "text",
    "start",
    ["primary+left", "home"],
    "Start of line",
    "В начало строки|Перейди в начало строки|Начало строки",
  ],
  [
    "text",
    "end",
    ["primary+right", "end"],
    "End of line",
    "В конец строки|Перейди в конец строки|Конец строки",
  ],
  [
    "text",
    "select-start",
    ["primary+shift+left", "shift+home"],
    "Select to the start of the line",
    "Выдели до начала строки",
  ],
  [
    "text",
    "select-end",
    ["primary+shift+right", "shift+end"],
    "Select to the end of the line",
    "Выдели до конца строки",
  ],
  [
    "text",
    "previous-word",
    ["alt+shift+left", "ctrl+shift+left"],
    "Select previous word",
    "Выдели предыдущее слово|Выдели слово слева",
  ],
  [
    "text",
    "next-word",
    ["alt+shift+right", "ctrl+shift+right"],
    "Select next word",
    "Выдели следующее слово|Выдели слово справа",
  ],
  [
    "text",
    "left",
    ["alt+left", "ctrl+left"],
    "Move one word left",
    "На слово влево|На слово назад",
  ],
  [
    "text",
    "right",
    ["alt+right", "ctrl+right"],
    "Move one word right",
    "На слово вправо|На слово вперёд",
  ],
  [
    "keys",
    "left",
    "left",
    "Press left arrow",
    "Стрелка влево|Нажми стрелку влево",
  ],
  [
    "keys",
    "right",
    "right",
    "Press right arrow",
    "Стрелка вправо|Нажми стрелку вправо",
  ],
  ["keys", "up", "up", "Press up arrow", "Стрелка вверх|Нажми стрелку вверх"],
  [
    "keys",
    "down",
    "down",
    "Press down arrow",
    "Стрелка вниз|Нажми стрелку вниз",
  ],
  [
    "keys",
    "next",
    "tab",
    "Next field|Press tab",
    "Следующее поле|Перейди к следующему полю|Нажми таб",
  ],
  [
    "keys",
    "previous",
    "shift+tab",
    "Previous field|Press shift tab",
    "Предыдущее поле|Перейди к предыдущему полю",
  ],
  [
    "keys",
    "switch",
    ["primary+tab", "alt+tab"],
    "Switch apps|Switch windows",
    "Переключи окно|Переключи приложение|Переключись на другое окно",
  ],
];
const tabs = [
  ["первую", "первая", "один"],
  ["вторую", "вторая", "два"],
  ["третью", "третья", "три"],
  ["четвёртую", "четвёртая", "четыре"],
  ["пятую", "пятая", "пять"],
  ["шестую", "шестая", "шесть"],
  ["седьмую", "седьмая", "семь"],
  ["восьмую", "восьмая", "восемь"],
];
const media = [
  [
    "louder",
    "Volume up|Turn up the volume",
    "Сделай громче|Увеличь громкость|Прибавь громкость|Звук громче",
  ],
  [
    "quieter",
    "Volume down|Turn down the volume",
    "Сделай тише|Уменьши громкость|Убавь громкость|Звук тише",
  ],
  ["mute", "Toggle mute", "Переключи звук|Переключи беззвучный режим"],
  [
    "play",
    "Play or pause media|Toggle playback",
    "Воспроизведение или пауза|Переключи воспроизведение",
  ],
  [
    "next",
    "Next track|Next song",
    "Следующий трек|Следующая песня|Включи следующий трек",
  ],
  [
    "previous",
    "Previous track|Previous song",
    "Предыдущий трек|Предыдущая песня|Включи предыдущий трек",
  ],
];
// Explicit alternatives for app names often transcribed in a different
// alphabet. These are searchable examples of existing commands, never
// a fuzzy match or an extra personal binding.
const russianVoice = {
  "open.spotify": "Открой приложение Spotify",
  "minimize.spotify": "Сверни, пожалуйста, приложение Spotify",
  "maximize.spotify": "Разверни приложение Spotify",
  "restore.spotify": "Восстанови приложение Spotify",
  "focus.spotify": "Переключись на приложение Spotify",
  "close.spotify": "Закрой приложение Spotify",
  "restore.edge": "Восстанови Эдж",
  "close.edge": "Закрой окно Microsoft Edge",
  "open.paint": "Открой Пэйнт",
  "minimize.paint": "Сверни Пэйнт",
  "close.paint": "Закрой Пэйнт",
  "open.whatsapp": "Открой Ватсап",
  "minimize.whatsapp": "Сверни Ватсап",
  "maximize.whatsapp": "Разверни Ватсап",
  "restore.whatsapp": "Восстанови Ватсап",
  "focus.whatsapp": "Переключись на Ватсап",
  "close.whatsapp": "Закрой Ватсап",
  "restore.teams": "Восстанови окно Teams",
  "close.teams": "Закрой Тимс",
  "minimize.steam": "Сверни Стим",
  "maximize.steam": "Разверни окно Steam",
  "open.word": "Открой приложение Ворд",
  "minimize.word": "Сверни окно Ворда",
  "maximize.word": "Разверни Ворд",
  "restore.word": "Восстанови Ворд",
  "focus.word": "Переключись на Ворд",
  "close.word": "Закрой окно Ворда",
  "open.vscode": "Открой приложение Вижуал Студио Код",
  "minimize.vscode": "Сверни окно Вижуал Студио Код",
  "maximize.vscode": "Разверни Visual Studio Code",
  "focus.vscode": "Переключись на окно Вижуал Студио Код",
  "close.vscode": "Закрой программу VS Code",
};
const mediaLabels = new Map(
  media.map(([id, en, ru]) => [id, [en.split("|")[0], ru.split("|")[0]]]),
);
const browserApp = (id) =>
  typeof id === "string" &&
  /^(?:(?:chrome|msedge|firefox|brave)\.exe|com\.(?:google\.Chrome|microsoft\.edgemac|brave\.Browser|apple\.Safari)|org\.mozilla\.firefox)$/i.test(
    id,
  );
const commandHelp = (text) =>
  /^(?:мои команды|(?:открой|покажи) (?:мои |список )?команды|(?:открой|покажи) список команд|что (?:ты )?умеешь|show (?:my )?commands|open commands|what can i say)$/iu.test(
    phraseKey(text),
  );
function phraseKey(text) {
  return spokenRussian(spoken(text.normalize("NFKC"))).replaceAll("ё", "е");
}
// GigaAM can leave only “close” or “close window” after losing a
// program name. A local transcript needs a named or explicit target,
// such as “close the current window”. Typed shortcuts stay unchanged.
function incompleteWindowCommand(text) {
  const key = phraseKey(text)
    .replace(/[,;:…]+$/u, "")
    .trim();
  return (
    /^(?:open|launch|start|close|minimi[sz]e|maximi[sz]e|restore|switch to|focus)(?: (?:the )?(?:window|app|application|program))?$/.test(
      key,
    ) ||
    /^(?:открой|открыть|запусти|запустить|закрой|закрыть|сверни|свернуть|разверни|развернуть|восстанови|восстановить|переключись на|перейди в|вернись в)(?: (?:окно|приложение|программу))?$/u.test(
      key,
    )
  );
}
function entries(platform) {
  const win = platform === "win32",
    mac = platform === "darwin",
    linux = platform === "linux";
  const list = [];
  function add(id, group, en, ru, operation) {
    list.push({
      id,
      group: groups[group] || group,
      en: en.split("|"),
      ru: ru.split("|"),
      ...operation,
    });
  }
  for (const [name, title, spokenName, availability] of apps) {
    if (!win && availability === "win") continue;
    const en =
      name === "files" && !win
        ? mac
          ? "Finder"
          : "Files"
        : name === "notepad" && mac
          ? "TextEdit"
          : title;
    const ru = name === "settings" && !win ? "настройки системы" : spokenName;
    const label =
      name === "camera"
        ? "Камера"
        : name === "browser"
          ? "Браузер"
          : name === "settings"
            ? "Параметры"
            : spokenName;
    const group = win && availability !== "open" ? [en, label] : "apps";
    add("open." + name, group, "Open " + en, "Открой " + ru, {
      step: { action: "open", text: name },
    });
    if (win && name === "chrome")
      add(
        "open.chrome-new",
        group,
        "Open a new Chrome window",
        "Открой новое окно Хрома|Открой новое окно Google Chrome|Открой новое окно Гугл Хром|Открой новое окно Гугл Хрома",
        { step: { action: "open", text: "new chrome window" } },
      );
    if (win && availability !== "open")
      for (const [action, verb, verbRu] of resize) {
        add(action + "." + name, group, verb + " " + en, verbRu + " " + ru, {
          window: { action, app: name },
        });
      }
  }
  if (win) {
    for (const [action, verb, verbRu] of resize)
      if (action !== "focus")
        add(
          action + ".active",
          "window",
          verb + " current window",
          verbRu + " текущее окно",
          { window: { action, app: undefined } },
        );
    add(
      "site.youtube",
      "web",
      "Open YouTube",
      "Открой YouTube|Открой Ютуб|Открой Ютуп",
      { site: "youtube" },
    );
  }
  for (const [id, en, ru] of folders)
    add("open." + id, "folders", "Open " + en, "Открой папку " + ru, {
      step: { action: "open", text: id },
    });
  for (const [group, key, chord, en, ru, scope] of keys) {
    if (linux && scope) continue;
    add(group + "." + key, group, en, ru, {
      step: {
        action: "press",
        text: typeof chord === "string" ? chord : chord[mac ? 0 : 1],
      },
      scope,
    });
  }
  tabs.forEach(([which, ordinal, word], index) => {
    const n = index + 1;
    add(
      "tabs." + n,
      "tabs",
      "Switch to tab " + n + "|Tab " + n + "|Go to tab " + n,
      "Переключись на " +
        which +
        " вкладку|Перейди на " +
        which +
        " вкладку|Открой " +
        which +
        " вкладку|" +
        ordinal +
        " вкладка|Вкладка " +
        word +
        "|Вкладка " +
        n +
        "|Переключись на вкладку " +
        n,
      { step: { action: "press", text: "primary+" + n } },
    );
  });
  for (const [direction, ru, sign] of [
    ["up", "вверх", -1],
    ["down", "вниз", 1],
  ]) {
    for (const little of [false, true])
      add(
        "scroll." + direction + (little ? "-little" : ""),
        "page",
        "Scroll " + direction + (little ? " a little" : ""),
        little
          ? "Прокрути немного " + ru
          : [
              "Прокрути",
              "Прокрутим",
              "Прокрути страницу",
              "Пролистай",
              "Листай",
            ]
              .map((verb) => verb + " " + ru)
              .join("|"),
        { step: { action: "scroll", dy: sign * (little ? 200 : 600) } },
      );
  }
  if (!linux)
    for (const [id, en, ru] of screens) {
      const phrase = "Switch to the " + en + " monitor";
      add(
        "screen." + id,
        "screens",
        phrase,
        "Переключись на " +
          ru +
          " монитор" +
          (id === "uhd"
            ? "|Переключись на 4 к монитор|Переключись на 4 k монитор"
            : ""),
        { screen: screenCommand(phrase) },
      );
    }
  add(
    "tools.screenshot",
    "tools",
    "Take a screenshot",
    "Сделай снимок экрана|Сделай скриншот|Скопируй снимок экрана",
    { step: { action: "copy_region", x: 0, y: 0, w: 1000, h: 1000 } },
  );
  add("tools.show", "tools", "Show numbers", "Покажи номера", {
    numbers: "show",
  });
  add("tools.hide", "tools", "Hide numbers", "Скрой номера|Убери номера", {
    numbers: "hide",
  });
  if (win)
    for (const [id, en, ru] of media)
      add("media." + id, "media", en, ru, { media: id });
  return list;
}
const conflict = "This phrase already has a command. Try another one.";
const invalid =
  "Use up to five short phrases with letters, numbers and spaces. Put each on its own line.";
function reserved(text) {
  return (
    stopPhrase(text) ||
    commandHelp(text) ||
    incompleteWindowCommand(text) ||
    isWorkflow(text) ||
    /^(?:yes|no|allow|cancel|stop|don't|do not|never|да|нет|отмена|отмени|отмени действие|не|разрешить|разрешаю|разреши|останови|остановись|прекрати|стоп|хватит|откажи|отклонить|type|press|label|record|click|нажми|введи|напиши|напечатай|отправь|удали|запусти команду|открой сайт|закрой все)(?: |$)/u.test(
      text,
    ) ||
    /(?:^| )(?:and then|then|затем|а потом|и потом)(?: |$)/u.test(text) ||
    /^(?:a little more|a bit more|scroll a little more|carry on|продолжай|продолжить)$/.test(
      text,
    ) ||
    local(text, "auto", "win32") ||
    windowCommand(text, "auto", "win32") ||
    screenCommand(text) ||
    numberCommand(text, true, "auto") !== undefined ||
    calculate(text, "auto")
  );
}
class CommandCatalog {
  constructor(platform = process.platform) {
    this.platform = platform;
    this.commands = new Map();
    this.en = new Map();
    this.ru = new Map();
    for (const entry of entries(platform)) {
      this.commands.set(entry.id, entry);
      for (const lang of ["en", "ru"])
        for (const name of entry[lang]) {
          const key = phraseKey(name);
          if (this[lang].has(key) && this[lang].get(key) !== entry)
            throw Error("Duplicate command " + entry.id);
          this[lang].set(key, entry);
        }
    }
  }
  read(saved) {
    if (this.cache && this.cache.source === saved) return this.cache;
    const owners = new Map(),
      phrases = {};
    const cache = { source: saved, owners, phrases };
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      for (const id of this.commands.keys()) {
        if (!Object.hasOwn(saved, id)) continue;
        let values;
        try {
          values = this.validate(saved[id]);
        } catch {
          continue;
        }
        phrases[id] = values;
        for (const value of values) {
          const key = phraseKey(value);
          // Two owners in a damaged or hand-edited file disable both.
          owners.set(key, owners.has(key) ? null : id);
        }
      }
      for (const [id, values] of Object.entries(phrases))
        phrases[id] = values.filter(
          (name) => owners.get(phraseKey(name)) === id,
        );
    }
    return (this.cache = cache);
  }
  validate(phrases) {
    if (!Array.isArray(phrases) || phrases.length > 5) throw Error(invalid);
    const used = new Set();
    return phrases.map((raw) => {
      if (
        typeof raw !== "string" ||
        raw.length > 80 ||
        /[\p{Cc}\p{Cf}]/u.test(raw)
      )
        throw Error(invalid);
      const value = raw
        .normalize("NFKC")
        .trim()
        .replace(/[.!?]+$/, "")
        .trim()
        .replace(/ +/g, " ");
      const key = phraseKey(value);
      if (
        value.length > 64 ||
        key.length < 2 ||
        !/\p{L}/u.test(key) ||
        !/^[\p{L}\p{M}\p{N}]+(?:[ '-][\p{L}\p{M}\p{N}]+)*$/u.test(value)
      )
        throw Error(invalid);
      if (
        used.has(key) ||
        this.en.has(key) ||
        this.ru.has(key) ||
        reserved(key)
      )
        throw Error(conflict);
      used.add(key);
      return value;
    });
  }
  update(saved, patch) {
    if (
      !patch ||
      typeof patch !== "object" ||
      Array.isArray(patch) ||
      Object.keys(patch).length !== 2 ||
      !Object.hasOwn(patch, "id") ||
      !Object.hasOwn(patch, "phrases") ||
      !this.commands.has(patch.id)
    )
      throw Error(invalid);
    const values = this.validate(patch.phrases);
    const { owners, phrases } = this.read(saved);
    for (const value of values) {
      const owner = owners.get(phraseKey(value));
      if (owner !== undefined && owner !== patch.id) throw Error(conflict);
    }
    const next = { ...phrases };
    if (values.length) next[patch.id] = values;
    else delete next[patch.id];
    return next;
  }
  list(saved, ru) {
    const { phrases } = this.read(saved);
    return [...this.commands.values()].map(
      ({ id, group, ru: russian, en, scope }) => ({
        id,
        group: group[ru ? 1 : 0],
        title: ru ? russian[0] : en[0],
        alternate: ru ? en[0] : russian[0],
        voiceExample:
          ru && this.platform === "win32" ? russianVoice[id] : undefined,
        terms: [...en.slice(1), ...russian.slice(1)],
        phrases: [...(phrases[id] || [])],
        scope,
      }),
    );
  }
  match(text, language = "auto", saved) {
    if (
      typeof text !== "string" ||
      text.length > 180 ||
      /[\p{Cc}\p{Cf}]/u.test(text.trim())
    )
      return;
    const key = phraseKey(text);
    const ru = language === "ru" || language === "auto";
    const command =
      this.en.get(key) ||
      (ru && this.ru.get(key)) ||
      this.commands.get(this.read(saved).owners.get(key));
    if (command) return command;
    if (this.platform === "win32") {
      const window = windowCommand(text, language, this.platform);
      if (window)
        return this.commands.get(
          window.action + "." + (window.app || "active"),
        );
      // Use the very same closed list for spoken names and titles. This
      // keeps "Открой Гугл Хром" on the named launch path when the bar
      // silently receives focus during a transcript.
      const launch = local(text, language, this.platform);
      if (launch?.action === "open") {
        const name =
          launch.text === "new chrome window" ? "chrome-new" : launch.text;
        const entry = this.commands.get("open." + name);
        if (entry?.step?.text === launch.text) return entry;
      }
    }
  }
}
module.exports = {
  CommandCatalog,
  phraseKey,
  incompleteWindowCommand,
  commandHelp,
  browserApp,
  appLabel,
  mediaLabels,
};
