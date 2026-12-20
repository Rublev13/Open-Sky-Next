const test = require("node:test");
const assert = require("node:assert/strict");
const { calculate } = require("../app/calculator");
const { stopPhrase } = require("../app/voice-turn");

test("only whole arithmetic requests, without shell input or a model", () => {
  for (const [command, expected] of [
    ["Посчитай 222 + 33.", "222 + 33 = 255"],
    ["Сколько будет восемь умножить на 7?", "8 × 7 = 56"],
    ["Один плюс 1 равно", "1 + 1 = 2"],
    ["Сколько будет 25 умножить на 4", "25 × 4 = 100"],
    ["Сосчитай, пожалуйста, сто двадцать три минус сорок", "123 − 40 = 83"],
    ["Сколько будет 43 982 + 2 021?", "43982 + 2021 = 46003"],
    ["два миллиона три тысячи одна плюс девять", "2003001 + 9 = 2003010"],
    ["9007199254740993 + 17", "9007199254740993 + 17 = 9007199254741010"],
    ["0,1 + 0,2", "0,1 + 0,2 = 0,3"],
    ["(12+4) / 8", "(12 + 4) ÷ 8 = 2"],
    ["5 минус 4 умножить на 3", "5 − 4 × 3 = −7"],
    ["-3*-2", "−3 × −2 = 6"],
    ["Посчитай 10 разделить на 4", "10 ÷ 4 = 2,5"],
    ["3/7*7", "3 ÷ 7 × 7 = 3"],
    ["What is 4 times 6?", "4 × 6 = 24"],
    ["9÷3=", "9 ÷ 3 = 3"],
  ]) {
    const value = calculate(command, "ru");
    assert.equal(value.text, expected, command);
    assert.equal(value.inCalculator, false);
  }
  assert.equal(calculate("calculate 1.5 plus 2", "en").text, "1.5 + 2 = 3.5");
  assert.match(calculate("4 / 3", "ru").text, /≈ 1,333333333333…/);
  assert.match(calculate("6 ÷ (4-4)", "ru").text, /ноль/);
});

test("explicit Calculator commands are distinct from a local answer", () => {
  for (const command of [
    "Посчитай в калькуляторе 12 плюс 17",
    "В калькуляторе посчитай двенадцать плюс семнадцать.",
    "Открой калькулятор и посчитай 12 + 17.",
    "Посчитай 12+17 в калькуляторе",
    "Calculate 12+17 in Calculator",
    "Открой калькулятор, посчитай двенадцать плюс семнадцать.",
    "Запусти калькулятор и реши пример 12 + 17.",
    "Посчитай в калькуляторе, сколько будет 12 плюс 17",
    "Open the calculator and calculate 12 + 17",
  ]) {
    const result = calculate(command, "ru");
    assert.equal(result.inCalculator, true, command);
    assert.equal(result.text, "12 + 17 = 29");
    assert.equal(result.expression, "12+17");
    assert.equal(result.value, "29");
  }
});

test("questions, dictation, approvals, dates and malformed math never become commands", () => {
  for (const text of [
    "",
    "да",
    "2",
    "пять",
    "Открой калькулятор",
    "Стоп",
    "Ctrl+C",
    "C++",
    "Не считай 3+4",
    "Введи 11+11",
    "Нажми 8",
    "12+2 и отправь",
    "2+3=7",
    "02.01.2020",
    "17/03/2024",
    "2026-03-07",
    "https://example.test/1+2",
    "4echo+3",
    "5**,3",
    "3.2.1 + 4",
    "2 4+2",
    "2^3",
    "2*(2+3",
    "00:30",
    "1+2; exit",
    "2+(process.exit())",
    "0x12+0x34",
    "5/0 extra",
    "да, посчитай 2+3",
    "четыре четыре плюс семь",
    "(2+3)(4+5)",
    "3+".repeat(5000) + "4",
  ])
    assert.equal(calculate(text, "ru"), undefined, text.slice(0, 40));
});

test("spoken stop is an explicit whole request", () => {
  for (const text of [
    "Стоп!",
    "Остановись.",
    "Перестань слушать",
    "stop listening",
    "Stop",
  ])
    assert.equal(stopPhrase(text), true);
  for (const text of [
    "Не останавливайся",
    "напечатай стоп",
    "Don't stop",
    "Stop the video",
    "стоп, открой",
    "Stopwatch",
  ])
    assert.equal(stopPhrase(text), false);
});
