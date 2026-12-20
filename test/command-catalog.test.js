const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CommandCatalog,
  commandHelp,
  incompleteWindowCommand,
  browserApp,
  phraseKey,
} = require("../app/command-catalog");
const { validate, local } = require("../app/commands");
const { windowCommand } = require("../app/window-command");
const { screenCommand } = require("../app/screen-command");
const { reference, existing } = require("../scripts/command-reference");

test("the public platform table matches the Windows, macOS and Linux catalogs", () => {
  assert.equal(
    existing(),
    reference(),
    "Run node scripts/command-reference.js",
  );
});

test("every advertised Russian and English phrase maps to one fixed local action", () => {
  for (const platform of ["win32", "darwin", "linux"]) {
    const commands = new CommandCatalog(platform);
    const list = commands.list({}, false);
    assert.ok(list.length >= (platform === "win32" ? 160 : 50), platform);
    assert.equal(new Set(list.map((c) => c.id)).size, list.length);
    for (const entry of list) {
      assert.ok(entry.group && entry.title && entry.alternate);
      assert.ok(!("step" in entry) && !("window" in entry));
      for (const phrase of [entry.title, entry.alternate]) {
        const action = commands.match(phrase, "auto");
        assert.equal(action?.id, entry.id, phrase);
        const { step, window, screen, numbers, media, site } = action;
        assert.equal(
          [step, window, screen, numbers, media, site].filter(Boolean).length,
          1,
          entry.id,
        );
        if (step && (platform === process.platform || step.action !== "open"))
          validate([{ ...step }]);
        if (window)
          assert.deepEqual(
            windowCommand(phrase, "auto", platform),
            window,
            phrase,
          );
        if (screen) assert.deepEqual(screenCommand(phrase), screen, phrase);
        if (media) assert.equal(platform, "win32");
        if (site) assert.equal(platform, "win32");
      }
    }
    const aliases = commands.update(
      {},
      { id: "open.calculator", phrases: ["Моя считалка", "Quick maths"] },
    );
    assert.equal(
      commands.match("Моя считалка!", "en", aliases).id,
      "open.calculator",
    );
    assert.equal(
      commands.match("Quick maths", "ru", aliases).id,
      "open.calculator",
    );
    assert.equal(
      commands.match("Закрой Хром", "auto")?.id,
      platform === "win32" ? "close.chrome" : undefined,
    );
    assert.equal(commands.match("Открой Калькулятор", "fr"), undefined);
    if (platform === "linux")
      assert.ok(!list.some(({ id }) => id.startsWith("screen.")));
  }
});
test("every spoken Windows example is a complete, built-in command", () => {
  const commands = new CommandCatalog("win32");
  const rows = commands.list({}, true);
  assert.ok(rows.filter((x) => x.voiceExample).length >= 30);
  for (const { id, title, voiceExample } of rows) {
    const text = voiceExample || title;
    assert.equal(incompleteWindowCommand(text), false, text);
    assert.equal(commands.match(text, "ru")?.id, id, text);
    assert.equal(commands.match(text, "auto")?.id, id, text);
    assert.equal(commands.match("не " + text, "ru"), undefined, text);
  }
  for (const platform of ["darwin", "linux"])
    assert.ok(
      new CommandCatalog(platform).list({}, true).every((x) => !x.voiceExample),
    );
  assert.ok(commands.list({}, false).every((x) => !x.voiceExample));
  for (const text of [
    "Закрой окно",
    "Закрой",
    "Разверни",
    "Close the window",
  ]) {
    assert.equal(incompleteWindowCommand(text), true);
    assert.throws(() =>
      commands.update({}, { id: "open.chrome", phrases: [text] }),
    );
  }
  assert.equal(commands.match("Закрой окно")?.id, "close.active");
  assert.equal(commands.match("Разверни окно")?.id, "maximize.active");
});

test("GigaAM app names and local compound forms stay exact", () => {
  const commands = new CommandCatalog("win32");
  for (const [phrase, want] of [
    ["Открой Гугл Хром.", "open.chrome"],
    ["Открой новое окно Гугл Хром.", "open.chrome-new"],
    ["Открой папку «Рабочий стол».", "open.desktop"],
    ['Открой папку "Рабочий стол".', "open.desktop"],
    ["Открой Слэк.", "open.slack"],
    ["Закрой Слак.", "close.slack"],
    ["Переключись на Файерфокс.", "focus.firefox"],
    ["Восстанови окно Файерфокса", "restore.firefox"],
    ["Сверни Microsoft Эдж.", "minimize.edge"],
    ["Разверни Майкрософт Edge.", "maximize.edge"],
    ["Открой Эксэл.", "open.excel"],
    ["Закрой Эксел.", "close.excel"],
    ["Восстанови VS код.", "restore.vscode"],
    ["Разверни Вижуал Студио Код.", "maximize.vscode"],
    ["Открой Вишуал Студио Код.", "open.vscode"],
    ["Разверни Ватсап.", "maximize.whatsapp"],
    ["Прокрутим вверх", "scroll.up"],
    ["Прокрутим вниз", "scroll.down"],
    ["Прокрути страницу вверх.", "scroll.up"],
    ["Подчеркни выделенные", "text.underline"],
    ["Масштаб — 100%", "page.reset"],
  ]) {
    for (const language of ["auto", "ru"]) {
      assert.equal(commands.match(phrase, language)?.id, want, phrase);
      assert.equal(commands.match("не " + phrase, language), undefined);
      assert.equal(
        commands.match(phrase + " и закрой окно", language),
        undefined,
      );
    }
  }
  for (const text of [
    "Открой рот",
    "Закрой рот",
    "Закрой все окна",
    "Нажми тап",
    "Закрой ОРТ",
    "Открой Пинт",
    "Открой приложение из интернета",
    "Открой папку «Рабочий стол» файл",
    'Открой папку "Калькулятор"',
    "Открой Слэк --debug",
    "Прокрутим вверх и нажми",
  ])
    assert.equal(commands.match(text, "auto"), undefined, text);
  assert.equal(commands.match("Разверни")?.id, "maximize.active");
  assert.equal(commands.match("Открой Эксел", "en"), undefined);
});

test("local commands handle inflection, tabs, documents, navigation and browser controls", () => {
  const commands = new CommandCatalog("win32");
  for (const [phrase, chord] of [
    ["Закрой текущую вкладку.", "primary+w"],
    ["Верни закрытую вкладку", "primary+shift+t"],
    ["Обнови страницу", "primary+r"],
    ["Переключись на третью вкладку", "primary+3"],
    ["Вкладка восемь", "primary+8"],
    ["Последняя вкладка", "primary+9"],
    ["Сбрось масштаб", "primary+0"],
    ["Менеджер загрузок", "primary+j"],
    ["Покажи историю браузера", "primary+h"],
    ["Добавь страницу в закладки", "primary+d"],
    ["Увеличь масштаб", "primary+="],
    ["В конец страницы", "ctrl+end"],
    ["Выдели следующее слово", "ctrl+shift+right"],
    ["Сделай жирным", "primary+b"],
    ["Отмени последнее действие", "primary+z"],
    ["Сохрани документ", "primary+s"],
    ["Go forward", "alt+right"],
    ["Close the current tab", "primary+w"],
  ])
    assert.deepEqual(
      commands.match(phrase, "auto")?.step,
      { action: "press", text: chord },
      phrase,
    );
  assert.equal(commands.match("Закрой вкладку", "ru").scope, "browser");
  assert.equal(
    commands.match("Открой новое окно Хрома", "ru").step.text,
    "new chrome window",
  );
  assert.equal(
    commands.match("Закрой Google Chrome", "ru").window.action,
    "close",
  );
  assert.equal(commands.match("Новый трек", "auto"), undefined);
  assert.equal(commands.match("Следующий трек", "auto").media, "next");
  assert.equal(commands.match("Покажи номера", "ru").numbers, "show");
  for (const size of ["4К", "4 к", "4 k"]) {
    const text = "Переключись на " + size + " монитор";
    assert.equal(commands.match(text, "ru").id, "screen.uhd");
    assert.deepEqual(commands.match(text, "ru").screen, screenCommand(text));
  }
  assert.equal(commands.match("открой youtube", "ru").site, "youtube");
  for (const name of [
    "chrome.exe",
    "firefox.exe",
    "com.google.Chrome",
    "org.mozilla.firefox",
  ])
    assert.ok(browserApp(name));
  for (const name of [
    "notchrome.exe",
    "cmd.exe",
    "code.exe",
    "explorer.exe",
    "C:/chrome.exe",
    null,
  ])
    assert.equal(browserApp(name), false);
  for (const name of [
    "Покажи команды.",
    "Открой список команд",
    "Мои команды",
    "What can I say?",
    "Show commands",
  ])
    assert.ok(commandHelp(name), name);
  assert.equal(commandHelp("напиши покажи команды"), false);
});
test("personal phrases are local, exact, normalized, editable and cleared without mutating preferences", () => {
  const commands = new CommandCatalog("win32");
  const old = Object.freeze({});
  const saved = commands.update(old, {
    id: "close.chrome",
    phrases: ["  Пора   домой. ", "Заканчиваем обзор!"],
  });
  assert.deepEqual(saved, {
    "close.chrome": ["Пора домой", "Заканчиваем обзор"],
  });
  assert.equal(phraseKey("Ёжик"), phraseKey("ежик"));
  const russian = commands
    .list(saved, true)
    .find((c) => c.id === "close.chrome");
  assert.equal(russian.title, "Закрой Google Chrome");
  assert.deepEqual(russian.phrases, saved["close.chrome"]);
  for (const phrase of [
    "Пора домой",
    "Опен Скай, пора домой!",
    "Заканчиваем обзор.",
    "ПОРА ДОМОЙ",
    "Пожалуйста, пора домой.",
  ]) {
    assert.equal(
      commands.match(phrase, "auto", saved)?.id,
      "close.chrome",
      phrase,
    );
  }
  for (const phrase of [
    "Пора",
    "я сказал пора домой",
    "не пора домой",
    "пора домой и нажми Enter",
    "type Пора домой",
    "Пора домой\nи спать",
  ]) {
    assert.equal(commands.match(phrase, "auto", saved), undefined, phrase);
  }
  assert.equal(local("type Пора домой").text, "Пора домой");
  const newer = commands.update(saved, {
    id: "close.chrome",
    phrases: ["Финиш браузера"],
  });
  assert.equal(commands.match("Пора домой", "auto", newer), undefined);
  assert.equal(
    commands.match("Финиш браузера", "auto", newer).id,
    "close.chrome",
  );
  assert.deepEqual(
    commands.update(newer, { id: "close.chrome", phrases: [] }),
    {},
  );
});
test("only fixed command identifiers and unique phrases can be saved", () => {
  const commands = new CommandCatalog("win32");
  const initial = { "open.calculator": ["Мой счётчик"] };
  for (const phrase of [
    "Мой счетчик",
    "Открой Калькулятор",
    "закрой гугл хром",
    "Закрой калькулятор",
    "Сверни окно",
    "Покажи номера",
    "Стоп!",
    "Остановись",
    "Прекрати слушать",
    "allow",
    "yes",
    "no",
    "да",
    "нет",
    "отмени",
    "разрешить",
    "не делай",
    "Cancel",
    "Click 5",
    "Press ctrl+a",
    "type test",
    "show commands",
    "переключись на второй монитор",
    "посчитай четыре плюс семь",
    "Сделай скриншот",
    "Вкладка 4",
    "Открой YouTube",
    "save workflow secret",
    "Run workflow anything",
    "open ../Documents",
    "https://example.com",
    "x".repeat(65),
    "два\nслова",
    "🎵",
    "ещё\u202eраз",
    "123",
    "test; run",
  ])
    assert.throws(
      () => commands.update(initial, { id: "open.chrome", phrases: [phrase] }),
      undefined,
      phrase,
    );
  for (const data of [
    null,
    {},
    { id: "__proto__", phrases: [] },
    { id: "open.chrome", phrases: ["фраза", "Фраза!"] },
    { id: "open.chrome", phrases: "test" },
    { id: "open.chrome", phrases: [123] },
    { id: "open.chrome", phrases: ["a", "b", "c", "d", "e", "f"] },
    { id: "open.chrome", phrases: [], step: { action: "type", text: "hello" } },
    { id: "close.anything", phrases: ["test"] },
  ])
    assert.throws(() => commands.update(initial, data));
  assert.deepEqual(initial, { "open.calculator": ["Мой счётчик"] });
  for (const bad of [
    false,
    null,
    { "open.chrome": ["bad\nvalue"] },
    { "close.chrome": ["стоп"] },
    { "open.chrome": ["Uncertain"], "close.chrome": ["UNCERTAIN"] },
    { unknown: ["Uncertain"] },
  ]) {
    const list = commands.list(bad, false);
    assert.ok(list.every((c) => !c.phrases.length));
    assert.equal(commands.match("uncertain", "auto", bad), undefined);
  }
});
test("catalog entries never interpret text as paths, arguments, extra actions or a choice of multiple windows", () => {
  const catalog = new CommandCatalog("win32");
  for (const phrase of [
    "Close Chrome and then click save",
    "не закрой Google Chrome",
    "закрой Хром и Edge",
    "открой все мои файлы",
    "Открой калькулятор и введи текст",
    "вкладка 11",
    "запусти команду",
    "Type open Chrome",
    "Закрой все окна",
    "Close C:/chrome.exe",
  ])
    assert.equal(catalog.match(phrase, "auto"), undefined, phrase);
});
