// Only complete, explicit user requests can change the work screen. The
// order is the one shown in Settings (main first), never a capture index.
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
  const text = input
    .trim()
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  const select =
    /^(?:переключись на|переключи на|работай на|используй|выбери|switch to|work on|use|select) (?:the )?(.+)$/u.exec(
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
  if (/^(?:4 ?[кk]|четыре ка|four k|uhd)$/u.test(keyword))
    return { ...query, resolution: [3840, 2160] };
  if (/^(?:full ?hd|фулл? (?:эйч ди|hd)|1080p)$/u.test(keyword))
    return { ...query, resolution: [1920, 1080] };
  const index = positions.findIndex((words) => words.includes(keyword));
  if (index >= 0) return { ...query, index };
  if (/^[1-9]\d?$/u.test(keyword))
    return { ...query, index: Number(keyword) - 1 };
}

function resolveScreen(query, screens) {
  if (query.index !== undefined) return screens[query.index];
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
