// Only complete, explicit user requests can change the work screen. The
// order is the one shown in Settings (main first), never a capture index.
const { spoken, spokenRussian } = require("./commands");
const positions = [
  ["1", "one", "first", "один", "первый", "первом", "первому"],
  ["2", "two", "second", "два", "второй", "втором", "второму"],
  ["3", "three", "third", "три", "третий", "третьем", "третьему"],
  ["4", "four", "fourth", "четыре", "четвертый", "четвертом", "четвертому"],
  ["5", "five", "fifth", "пять", "пятый", "пятом", "пятому"],
  ["6", "six", "sixth", "шесть", "шестой", "шестом", "шестому"],
  ["7", "seven", "seventh", "семь", "седьмой", "седьмом", "седьмому"],
  ["8", "eight", "eighth", "восемь", "восьмой", "восьмом", "восьмому"],
];

function screenCommand(input) {
  if (typeof input !== "string" || input.length > 180) return;
  const text = spokenRussian(spoken(input))
    .replaceAll("ё", "е")
    .replace(
      /^(переключись|переключи|используй|выбери|покажи|работай),? пожалуйста,? /u,
      "$1 ",
    );
  const select =
    /^(?:переключись на|переключи на|работай на|используй|выбери|покажи|switch to|work on|use|select) (?:the )?(.+)$/u.exec(
      text,
    );
  const describe =
    /^(?:(?:опиши[ ,]+)?что (?:ты видишь |видно |сейчас )?на|опиши|describe(?: what's on| what is on)?|what(?:'s| is) on|what do you see on) (?:the )?(.+)$/u.exec(
      text,
    );
  const target = (select || describe)?.[1];
  if (!target) return;
  const name =
    /^(?:(.+) )?(?:экран(?:е)?|монитор(?:е)?|диспле[йе]|monitor|screen|display)(?: (?:номер |number |№ ?|#)?(.+))?$/u.exec(
      target,
    );
  if (!name || Boolean(name[1]) === Boolean(name[2])) return;
  const keyword = name[1] || name[2];
  const query = { describe: !!describe };
  if (/^(?:основной|основном|главный|главном|main|primary)$/u.test(keyword))
    return { ...query, main: true };
  if (/^(?:дополнительный|дополнительном|secondary)$/u.test(keyword))
    return { ...query, secondary: true };
  if (/^(?:левый|левом|слева|left)$/u.test(keyword))
    return { ...query, edge: "left" };
  if (/^(?:правый|правом|справа|right)$/u.test(keyword))
    return { ...query, edge: "right" };
  if (/^(?:верхний|верхнем|сверху|top)$/u.test(keyword))
    return { ...query, edge: "top" };
  if (/^(?:нижний|нижнем|снизу|bottom)$/u.test(keyword))
    return { ...query, edge: "bottom" };
  if (/^(?:4 ?(?:ка?|k)|четыре ка|four k|uhd)$/u.test(keyword))
    return { ...query, resolution: [3840, 2160] };
  if (/^(?:full ?hd|фулл? (?:эйч ди|hd)|1080p)$/u.test(keyword))
    return { ...query, resolution: [1920, 1080] };
  const index = positions.findIndex((words) => words.includes(keyword));
  if (index >= 0) return { ...query, index };
  if (/^[1-9]\d?$/u.test(keyword))
    return { ...query, index: Number(keyword) - 1 };
}

function resolveScreen(query, screens, layout = []) {
  if (query.index !== undefined) return screens[query.index];
  if (query.edge || query.secondary) {
    // Include the full OS layout when proving uniqueness. A mirrored
    // or unidentified display cannot silently become the other screen.
    if (
      layout.length < 2 ||
      screens.length !== layout.length ||
      !screens.every((s) => layout.filter((d) => d.id === s.id).length === 1)
    )
      return;
    if (query.secondary)
      return screens.length === 2 && screens.some((s) => s.main)
        ? screens.find((s) => !s.main)
        : undefined;
    const horizontal = query.edge === "left" || query.edge === "right";
    const from = horizontal ? "x" : "y",
      size = horizontal ? "width" : "height";
    if (
      !layout.every(
        (d) =>
          Number.isFinite(d.bounds?.[from]) &&
          Number.isFinite(d.bounds[size]) &&
          d.bounds[size] > 0,
      )
    )
      return;
    const precedes = (a, b) =>
      a.bounds[from] + a.bounds[size] <= b.bounds[from];
    const first = query.edge === "left" || query.edge === "top";
    // No ordering by centers. Two stacked left displays are ambiguous.
    const match = layout.find((a) =>
      layout.every((b) => a === b || (first ? precedes(a, b) : precedes(b, a))),
    );
    return match && screens.find((s) => s.id === match.id);
  }
  const matches = screens.filter(({ main, width, height }) => {
    if (query.main) return main;
    const [w, h] = query.resolution;
    // Rounding DIP bounds at 125% or 175% can cost a native pixel.
    return (
      Math.abs(Math.max(width, height) - w) <= 1 &&
      Math.abs(Math.min(width, height) - h) <= 1
    );
  });
  return matches.length === 1 ? matches[0] : undefined;
}

function screenMessage(screen, index, language) {
  const ru = language === "ru";
  if (!screen)
    return ru
      ? "Не удалось однозначно выбрать монитор. Укажите его номер из настроек."
      : "I couldn't identify one display. Use the screen number from Settings.";
  const title = screen.main
    ? ru
      ? "Основной экран"
      : "Main screen"
    : (ru ? "Экран " : "Screen ") + (index + 1);
  return (
    title +
    " · " +
    screen.width +
    " × " +
    screen.height +
    " · " +
    screen.scale +
    "%"
  );
}
module.exports = { screenCommand, resolveScreen, screenMessage };
