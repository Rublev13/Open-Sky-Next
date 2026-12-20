// An arithmetic request is data. Recognize a whole bounded expression,
// then do exact fraction arithmetic locally. Nothing is evaluated as code.
const words = new Map();
for (const [list, step, start] of [
  [
    "ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать",
    1,
    0,
  ],
  [
    "двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто",
    10,
    20,
  ],
  [
    "сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот",
    100,
    100,
  ],
  ["одна две", 1, 1],
  ["нуль одно", 1, 0],
  ["zero one two three four five six seven eight nine ten", 1, 0],
])
  list
    .split(" ")
    .forEach((word, index) => words.set(word, start + step * index));

const scales = new Map();
for (const [names, value] of [
  ["тысяча тысячи тысяч тысячу", 1000],
  ["миллион миллиона миллионов", 1e6],
  ["миллиард миллиарда миллиардов", 1e9],
])
  for (const word of names.split(" ")) scales.set(word, value);

function numeral(part) {
  if (/^(?:\d+|\d{1,3}(?: \d{3})+)(?:[.,]\d+)?$/.test(part))
    return part.replaceAll(" ", "").replace(",", ".");
  let total = 0,
    group = 0,
    limit = 1000,
    previous = Infinity;
  for (const word of part.split(" ")) {
    if (scales.has(word)) {
      const multiplier = scales.get(word);
      if (multiplier >= previous || (!group && total)) return;
      total += (group || 1) * multiplier;
      previous = multiplier;
      group = 0;
      limit = 1000;
    } else {
      const n =
        words.get(word) ?? (/^\d{1,3}$/.test(word) ? Number(word) : undefined);
      if (n == null || n >= limit || (n === 0 && part !== word)) return;
      group += n;
      limit = n >= 100 && !(n % 100) ? 100 : n >= 20 && !(n % 10) ? 10 : 0;
    }
  }
  return String(total + group);
}

function decimal(n, d, sep) {
  if (d === 0n) return;
  const minus = n < 0n !== d < 0n && n !== 0n;
  if (n < 0n) n = -n;
  if (d < 0n) d = -d;
  let result = (minus ? "−" : "") + String(n / d);
  n %= d;
  if (n) {
    result += sep;
    for (let i = 0; n && i < 12; i++) {
      n *= 10n;
      result += String(n / d);
      n %= d;
    }
    if (n) result += "…";
  }
  return result;
}

function calculate(text, language) {
  if (typeof text !== "string" || text.length > 384) return;
  const source = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "")
    .trim();
  const inCalculator = /калькулятор|calculator/.test(source);
  const ru = language === "ru" || /[а-яё]/.test(source);
  const sep = ru ? "," : ".";
  const body = source
    .replace(/^пожалуйста,? /, "")
    .replace(
      /^(?:(?:открой|запусти) (?:калькулятор|calculator),? (?:и )?|в калькуляторе,? |(?:open|launch) (?:the )?calculator and )/,
      "",
    )
    .replace(
      /^(?:посчитай|сосчитай|рассчитай|вычисли|реши|сколько (?:будет|получится)|чему равно|calculate|what is|what's)(?:,? пожалуйста,?)?[:,]? /,
      "",
    )
    .replace(
      /^(?:в (?:калькуляторе|калькулятор)|in (?:the )?calculator)[:,]? /,
      "",
    )
    .replace(/ (?:в калькуляторе|in (?:the )?calculator)$/, "")
    .replace(/^(?:сколько будет|выражение|пример) /, "")
    .replace(/(?: равно| equals|=)$/, "")
    .trim();
  if (
    !body ||
    /^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(body) ||
    /(?:^|\D)0x/.test(body)
  )
    return;
  const input = body
    .replace(/[х×x]/gu, (s, i) =>
      s === "×" || (/\d/.test(body[i - 1]) && /\d/.test(body[i + 1])) ? "*" : s,
    )
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/(?<!\p{L})(?:плюс|прибавить|plus)(?!\p{L})/gu, "+")
    .replace(/(?<!\p{L})(?:минус|вычесть|minus)(?!\p{L})/gu, "-")
    .replace(
      /(?<!\p{L})(?:умножить на|помножить на|умножить|times|multiplied by|[хx])(?!\p{L})/gu,
      "*",
    )
    .replace(
      /(?<!\p{L})(?:разделить на|поделить на|делить на|divided by)(?!\p{L})/gu,
      "/",
    );
  if (!/[-+*/]/.test(input) || /[^0-9а-яёa-z +*/.,()-]/u.test(input)) return;
  const tokens = input
    .split(/([()+*/-])/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length > 80) return;
  let pos = 0,
    operations = 0;
  let label = "",
    expression = "";
  const symbol = { "+": "+", "-": "−", "*": "×", "/": "÷" };
  function atom(depth) {
    if (depth > 12) return;
    let sign = 1n;
    if (tokens[pos] === "-") {
      pos++;
      sign = -1n;
      label += "−";
      expression += "-";
    }
    if (tokens[pos] === "(") {
      pos++;
      label += "(";
      expression += "(";
      const value = sum(depth + 1);
      if (!value || tokens[pos++] !== ")") return;
      label += ")";
      expression += ")";
      return [sign * value[0], value[1]];
    }
    const token = tokens[pos++];
    if (!token || /[()+*/-]/.test(token)) return;
    const value = numeral(token);
    if (!value || value.length > 48) return;
    label += value.replace(".", sep);
    expression += value;
    const [whole, fraction = ""] = value.split(".");
    return [sign * BigInt(whole + fraction), 10n ** BigInt(fraction.length)];
  }
  function binary(depth, read, operators) {
    const first = read(depth);
    if (!first) return;
    let [a, b] = first;
    while (operators.includes(tokens[pos])) {
      const op = tokens[pos++];
      label += " " + symbol[op] + " ";
      expression += op;
      operations++;
      const second = read(depth);
      if (!second) return;
      const [c, d] = second;
      if (b === 0n || d === 0n) b = 0n;
      else if (op === "*") {
        a *= c;
        b *= d;
      } else if (op === "/") {
        a *= d;
        b *= c;
      } else {
        a = a * d + (op === "+" ? 1n : -1n) * c * b;
        b *= d;
      }
    }
    return [a, b];
  }
  const product = (depth) => binary(depth, atom, ["*", "/"]);
  const sum = (depth) => binary(depth, product, ["+", "-"]);
  const result = sum(0);
  if (!result || pos !== tokens.length || !operations) return;
  const value = decimal(...result, sep);
  if (value == null)
    return {
      text: ru ? "На ноль делить нельзя." : "Cannot divide by zero.",
      inCalculator: false,
    };
  const equal = value.endsWith("…") ? " ≈ " : " = ";
  return { text: label + equal + value, expression, value, inCalculator };
}

module.exports = { calculate };
