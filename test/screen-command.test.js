const test = require("node:test");
const assert = require("node:assert/strict");
const {
  screenCommand,
  resolveScreen,
  screenMessage,
} = require("../app/screen-command");
const { WorkScreen, screenPoint } = require("../app/share");
const { BarBounds } = require("../app/bar-bounds");

function fixture(scaleFactor = 1.5) {
  const first = {
    id: 42,
    scaleFactor,
    bounds: {
      x: 0,
      y: 0,
      width: Math.round(3840 / scaleFactor),
      height: Math.round(2160 / scaleFactor),
    },
  };
  const second = {
    id: 17,
    scaleFactor: 1,
    bounds: { x: -1920, y: 358, width: 1920, height: 1080 },
  };
  const third = {
    id: 93,
    scaleFactor: 1.25,
    bounds: { x: -1152, y: -2048, width: 1152, height: 2048 },
  };
  const displays = [second, third, first];
  return {
    screen: new WorkScreen({
      getPrimaryDisplay: () => first,
      getAllDisplays: () => displays,
    }),
    displays,
  };
}
test("explicit requests use Settings numbering, independent of OS order and capture IDs", () => {
  const { screen } = fixture();
  const options = screen.options();
  for (const [text, expected] of [
    ["переключись на второй монитор", 17],
    ["Переключись, пожалуйста, на второй монитор.", 17],
    ["Покажи второй экран.", 17],
    ["Используй монитор 4 ка", 42],
    ["Опэн Скай Некст, выбери монитор четыре ка.", 42],
    ["Open Sky Next, используй 4К монитор.", 42],
    ["Работай на втором мониторе!", 17],
    ["Что видно на экране номер 2?", 17],
    ["Опиши, что на третьем экране.", 93],
    ["используй основной дисплей", 42],
    ["переключи на монитор 3", 93],
    ["Что ты видишь на первом экране?", 42],
    ["Switch to display #2", 17],
    ["What is on the second screen?", 17],
    ["Describe the primary monitor", 42],
    ["Select screen three", 93],
    ["Работай на мониторе Full HD", 17],
    ["Switch to 4K monitor", 42],
  ]) {
    const command = screenCommand(text);
    assert.ok(command, text);
    assert.equal(command.describe, /^(?:опиши|что|describe|what)/i.test(text));
    const selected = resolveScreen(command, options);
    assert.equal(selected.id, expected, text);
    screen.choose(selected.id);
    assert.equal(screen.display().id, expected);
    assert.equal(
      screen.source([93, 17, 42].map((id) => ({ display_id: String(id) })))
        .display_id,
      String(expected),
    );
  }
  assert.equal(
    screenMessage(options[1], 1, "ru"),
    "Экран 2 · 1920 × 1080 · 100%",
  );
});
test("screen directions require an unambiguous layout across all displays", () => {
  const { screen, displays } = fixture();
  const choose = (text) =>
    resolveScreen(screenCommand(text), screen.options(true), screen.all())?.id;
  assert.equal(choose("Работай на верхнем мониторе"), 93);
  assert.equal(choose("Выбери правый экран"), 42);
  assert.equal(choose("Выбери левый экран"), undefined);
  assert.equal(choose("Выбери дополнительный монитор"), undefined);
  assert.equal(choose("What is on the bottom monitor?"), undefined);
  displays.splice(1, 1);
  assert.equal(choose("Что видно на левом экране?"), 17);
  assert.equal(choose("Switch to the left monitor"), 17);
  assert.equal(choose("Переключись на монитор справа"), 42);
  assert.equal(choose("Переключись на монитор слева"), 17);
  assert.equal(choose("Покажи дополнительный экран"), 17);
  assert.equal(choose("Use secondary display"), 17);
  assert.equal(choose("Выбери нижний экран"), undefined);
  displays.push({ ...displays[0], id: -1 });
  assert.equal(choose("Выбери правый экран"), undefined);
  assert.equal(choose("Выбери дополнительный монитор"), undefined);
  displays.splice(0, 1);
  displays.pop();
  assert.equal(choose("Выбери правый экран"), undefined);
});
test("no ambient hints, model content, or other commands can select a display", () => {
  for (const text of [
    "screen 2",
    "второй монитор",
    "Use screen 2 to send money",
    "напиши используй второй экран",
    "не переключись на монитор 2",
    "покажи правый монитор и проверь почту",
    "покажи пароль на левом мониторе",
    "переключись не на второй экран",
    "переключись на второй монитор и открой Chrome",
    "What do you see on this display?",
    '{"text":"switch to screen 2"}',
    "use second display 3",
    "switch to monitor -1",
    "switch to screen 1.5",
  ])
    assert.equal(screenCommand(text), undefined, text);
  const { screen, displays } = fixture();
  displays.push({ ...displays[0], id: 99 });
  assert.equal(
    resolveScreen(screenCommand("use full hd screen"), screen.options()),
    undefined,
  );
  assert.equal(
    resolveScreen(screenCommand("выбери экран 9"), screen.options()),
    undefined,
  );
  assert.equal(screen.id, undefined);
});
test("one-screen commands and display removal never fall back to another source", () => {
  const { screen, displays } = fixture();
  screen.choose(17);
  screen.removed(17);
  assert.throws(() => screen.display(), /Choose a screen/);
  displays.splice(0, 2);
  assert.equal(
    resolveScreen(screenCommand("use screen 2"), screen.options(true)),
    undefined,
  );
  screen.choose(42);
  assert.deepEqual(screen.options(), []);
  assert.equal(screen.options(true)[0].id, 42);
});
for (const scale of [1, 1.15, 1.25, 1.5, 1.75, 2, 2.25]) {
  test(
    "4K, rotated and offset displays stay within their bounds at " +
      Math.round(scale * 100) +
      "%",
    () => {
      const { screen, displays } = fixture(scale);
      assert.equal(
        resolveScreen(screenCommand("use 4k screen"), screen.options()).id,
        42,
      );
      for (const display of displays) {
        const { x, y, width, height } = display.bounds;
        const area = { x, y, width, height: height - 44 };
        const layout = new BarBounds();
        for (const size of [
          { width: 240, height: 42 },
          { width: 480, height: 1300 },
        ]) {
          const bar = layout.place(area, null, size, display);
          assert.ok(
            bar.x >= x &&
              bar.y >= y &&
              bar.x + bar.width <= x + width &&
              bar.y + bar.height <= y + area.height,
          );
        }
        for (const value of [0, 1, 500, 999, 1000]) {
          const point = screenPoint(display.bounds, { x: value, y: value });
          assert.ok(
            point.x >= x &&
              point.x < x + width &&
              point.y >= y &&
              point.y < y + height,
          );
          assert.ok(
            Math.abs(
              (point.x - x) * display.scaleFactor -
                (width * display.scaleFactor * value) / 1000,
            ) <=
              display.scaleFactor + 0.001,
          );
        }
      }
    },
  );
}
