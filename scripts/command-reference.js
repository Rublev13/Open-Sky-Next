// Generate the public reference from the same platform-specific lists used
// in Settings. Ignore local bindings and never read an application profile.
const { readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { CommandCatalog } = require("../app/command-catalog");
const platforms = new Map([
  ["win32", "Windows"],
  ["darwin", "macOS"],
  ["linux", "Linux"],
]);
const target = path.join(__dirname, "../docs/command-reference.md");
const groupNames = {
  open: "Программы и папки",
  site: "Сайты",
  tabs: "Вкладки браузера",
  web: "Браузер",
  page: "Масштаб и прокрутка",
  scroll: "Масштаб и прокрутка",
  text: "Текст и документы",
  screen: "Мониторы",
  tools: "Снимки и номера элементов",
  media: "Звук и мультимедиа",
};
function reference() {
  const groups = new Map();
  const totals = [];
  for (const [platform, os] of platforms) {
    const catalog = new CommandCatalog(platform);
    totals.push(os + " — **" + catalog.commands.size + "**");
    for (const row of catalog.list({}, true)) {
      const prefix = row.id.split(".")[0];
      const heading = catalog.commands.get(row.id).window
        ? "Управление окнами"
        : groupNames[prefix] || "Навигация с клавиатуры";
      if (!groups.has(heading)) groups.set(heading, new Map());
      const rows = groups.get(heading);
      const key = [row.id, row.title, row.alternate, row.scope].join("/");
      if (!rows.has(key)) rows.set(key, { ...row, platforms: new Set() });
      rows.get(key).platforms.add(platform);
    }
  }
  const lines = [
    "[← Open Sky Next](../README.md) · [Другие команды и синтаксис](commands.md)",
    "",
    "# Голосовые и текстовые команды",
    "",
    totals.join(" · "),
    "",
    "Откройте **Настройки → Команды** или скажите «Покажи команды». Для каждого действия можно сохранить до пяти своих фраз. Введите их по одной на строку. Для удаления очистите поле и нажмите **Сохранить**. Стандартные фразы продолжают работать.",
    "",
    "В таблицах приведены основные формулировки из панели. Числа учитывают каждое действие с конкретной программой отдельно. Варианты произношения и ваши фразы в счётчик не входят. Для русских команд выберите русский язык или автоопределение. На Linux доступность управления зависит от [среды рабочего стола](linux.md).",
    "",
    "Сначала выберите экран и откройте нужное приложение. В строках с пометкой «браузер» или «редактор» проверяется активная программа. «Закрой Google Chrome» запрашивает закрытие одного окна. «Закрой вкладку» относится к текущей вкладке. Если окно запрашивает сохранение, ответьте в самом приложении.",
    "",
    "В Windows с локальным распознаванием указывайте название программы или говорите «текущее окно». Фразы «Разверни» и «Закрой окно» без явного указания цели требуют уточнения. Введённые с клавиатуры сокращения сохраняются.",
    "",
    "Голосовое «Стоп» завершает сеанс с локальным распознаванием. Кнопка остановки и клавиша Esc работают независимо от модели.",
    "",
  ];
  const examples = new CommandCatalog("win32")
    .list({}, true)
    .filter((row) => row.voiceExample);
  lines.push(
    "## Как произнести название программы в Windows",
    "",
    "Если GigaAM пропускает английское название или записывает его кириллицей, попробуйте правую колонку. Эти фразы уже работают и не занимают места среди пяти личных вариантов. Подсказка также видна в разделе **Настройки → Команды** при выборе действия на русском языке.",
    "",
    "Сначала проверьте фразу через **Настройки → Голос → Проверить микрофон**. В режиме проверки команда не выполняется. Два синтезированных голоса Windows произнесли каждую из этих фраз. Произношение и фоновый шум влияют на результат. [Как повторить проверку](verification.md).",
    "",
    "| Найдите команду | Попробуйте сказать |",
    "| --- | --- |",
    ...examples.map(
      (row) => "| " + row.title + " | " + row.voiceExample + " |",
    ),
    "",
  );
  for (const [heading, rows] of groups) {
    lines.push(
      "## " + heading,
      "",
      "| По-русски | In English | Windows | macOS | Linux | Условие |",
      "| --- | --- | :---: | :---: | :---: | --- |",
    );
    for (const row of rows.values()) {
      const scope =
        { browser: "браузер", document: "редактор" }[row.scope] || "";
      const cells = [
        row.title,
        row.alternate,
        ...Array.from(platforms.keys(), (p) =>
          row.platforms.has(p) ? "✓" : "—",
        ),
        scope,
      ];
      lines.push(
        "| " +
          cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ") +
          " |",
      );
    }
    lines.push("");
  }
  lines.push(
    "Справочник собирается из [каталога приложения](../app/command-catalog.js) командой `node scripts/command-reference.js`.",
    "",
  );
  return lines.join("\n");
}
if (require.main === module) writeFileSync(target, reference());
module.exports = {
  reference,
  existing: () => readFileSync(target, "utf8").replace(/\r\n/g, "\n"),
};
