// Opt-in Windows test. Synthesize only these fixed phrases via a local
// Windows voice. Microphone and network input are never requested.
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");
const assert = require("node:assert/strict");
const { GigaAM } = require("../app/gigaam");
const { speechSample } = require("./speech-sample");
const { wave } = require("../app/speech");
const {
  usePackagedWhisper,
  ready,
  transcribe,
} = require("../app/local-services");
const { local } = require("../app/commands");
const { calculate } = require("../app/calculator");
const { stopPhrase } = require("../app/voice-turn");
const { screenCommand } = require("../app/screen-command");
const { numberCommand } = require("../app/controls/numbers");
const { windowCommand } = require("../app/window-command");
const {
  CommandCatalog,
  commandHelp,
  incompleteWindowCommand,
} = require("../app/command-catalog");

const voiceCommands = [
  ["Закрой Гугл Хром.", "close.chrome"],
  ["Закрой Хром.", "close.chrome"],
  ["Закрой окно Хрома.", "close.chrome"],
  ["Переключись на Хром.", "focus.chrome"],
  ["Закрой калькулятор.", "close.calculator"],
  ["Закрой вкладку.", "tabs.close"],
  ["Верни закрытую вкладку.", "tabs.reopen"],
  ["Переключись на третью вкладку.", "tabs.3"],
  ["Обнови страницу.", "web.refresh"],
  ["Перейди вперёд.", "web.forward"],
  ["Увеличь масштаб.", "page.larger"],
  ["Сбрось масштаб.", "page.reset"],
  ["Выдели следующее слово.", "text.next-word"],
  ["Покажи историю браузера.", "web.history"],
  ["Сделай тише.", "media.quieter"],
  ["Следующий трек.", "media.next"],
  ["Покажи команды.", "help"],
  ["Закончи просмотр.", "close.chrome"],
  ["Моя считалка.", "open.calculator"],
  ["Не закрывай Хром.", undefined],
  ["Закрой все окна.", undefined],
  ["Сохрани документ.", "text.save"],
  ["Открой папку Загрузки.", "open.downloads"],
  ["Открой Диспетчер задач.", "open.taskmanager"],
  ["Переключись на калькулятор.", "focus.calculator"],
  ["Разверни.", "clarify"],
  ["Закрой окно.", "clarify"],
  ["Закрой текущее окно.", "close.active"],
  ["Разверни Ватсап.", "maximize.whatsapp"],
];

const phrases = [
  "Открой Гугл Хром.",
  "Открой калькулятор.",
  "Посчитай двести двадцать два плюс тридцать три.",
  "Сколько будет восемь умножить на семь?",
  "Какие цвета на картинке слева направо?",
  "Открой новую вкладку.",
  "Перестань слушать.",
  "Переключись на второй монитор.",
  "Используй основной экран.",
  "Посчитай в калькуляторе двенадцать плюс семнадцать.",
  "Покажи номера.",
  "Нажми номер семь.",
  "Сверни калькулятор.",
  "Разверни калькулятор на весь экран.",
  "Восстанови окно калькулятора.",
  "Сверни Хром.",
  "Разверни Гугл Хром.",
  "Запусти приложение Блокнот.",
  "Открой мне, пожалуйста, калькулятор.",
  "Разверни текущее окно.",
  "Нажми кнопку Сохранить.",
  "Переключись на левый монитор.",
  "Выбери экран справа.",
  "Переключись, пожалуйста, на второй монитор.",
  "Используй монитор четыре ка.",
  "Используй монитор фул эйч ди.",
  "Опен Скай Некст, открой Гугл Хром.",
  "Открой окно калькулятора.",
  "Открой новое окно Хрома.",
  "Переключись на дополнительный экран.",
  "Покажи второй экран.",
  "Выбери верхний монитор.",
  "Переключись на нижний экран.",
  ...voiceCommands.map(([text]) => text),
];
const phrasesPerVoice = phrases.length;
function synthetic(samples = phrases) {
  const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$cls=[Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$async=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation' + [char]96 + '1') } | Select-Object -First 1
$target=[Windows.Media.SpeechSynthesis.SpeechSynthesisStream,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$awaitStream=$async.MakeGenericMethod($target)
foreach ($voice in ($cls::AllVoices | Where-Object {$_.Language -like 'ru-*'})){
  $s=$cls::new()
  $s.Voice=$voice
  foreach ($words in @(${samples.map((text) => "'" + text.replaceAll("'", "''") + "'").join(",")})){
    $op=$s.SynthesizeTextToStreamAsync($words)
    $task=$awaitStream.Invoke($null,@($op))
    $task.Wait()
    $stream=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result)
    $out=[IO.MemoryStream]::new()
    $stream.CopyTo($out)
    [Console]::WriteLine([Convert]::ToBase64String($out.ToArray()))
    $out.Dispose()
    $stream.Dispose()
  }
  $s.Dispose()
}
`;
  if (process.platform !== "win32")
    throw Error("Windows with an installed Russian voice is required.");
  const output = execFileSync(
    join(
      process.env.SystemRoot,
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    {
      encoding: "utf8",
      maxBuffer: 96 * 1024 * 1024,
      timeout: 120000,
      windowsHide: true,
    },
  );
  if (!output.trim())
    throw Error(
      "Install a Russian voice in Windows settings to run this test.",
    );
  const clips = output
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const data = Buffer.from(line, "base64"),
        at = data.indexOf("data");
      assert.equal(data.readUInt16LE(20), 1);
      assert.equal(data.readUInt16LE(22), 1);
      assert.equal(data.readUInt32LE(24), 16000);
      assert.equal(data.readUInt16LE(34), 16);
      assert.ok(at >= 36);
      return data.subarray(at + 8, at + 8 + data.readUInt32LE(at + 4));
    });
  assert.equal(clips.length % samples.length, 0);
  return clips;
}
// Google FLEURS ru_ru, id 2668014690611039917, CC BY 4.0, full and excerpt.
// https://huggingface.co/datasets/google/fleurs
// https://creativecommons.org/licenses/by/4.0/
// Fetch the public clip only for this opt-in test. No mic or user recordings.
async function checkSample(engine) {
  const { createHash } = require("node:crypto");
  const { selected } = require("../app/gigaam");
  const signal = AbortSignal.timeout(90000);
  const bytes = await speechSample(
    "https://raw.githubusercontent.com/handy-computer/transcribe.cpp/fcdf11ce393741db1bf7a84c9d3b6d74c6684866/samples/ru-short.wav",
    { signal },
  );
  assert.equal(bytes.length, 351404);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "9c3842abea451bf1254572400e885f7db89677ec0d350057da88c3401c257959",
  );
  const rejectNetwork = () => {
    throw Error("Recognition must use GigaAM over the local pipes");
  };
  usePackagedWhisper(null, (language) =>
    selected({}, language, "ru") ? engine : null,
  );
  try {
    const start = Date.now();
    await ready("whisper", rejectNetwork, signal, "ru");
    const text = await transcribe(
      "data:audio/wav;base64," + bytes.toString("base64"),
      rejectNetwork,
      signal,
      "ru",
    );
    assert.match(text, /не следует просить брать на себя обязательства/iu);
    assert.match(text, /ответственности и возможностей/iu);
    // The first 1.5 s of the same CC BY 4.0 clip are a temporary alias.
    // Verify recognition and routing twice. No command is executed.
    const short = wave(bytes.subarray(44, 44 + 48000), 16000);
    const aliases = { "open.calculator": ["Он добавил"] };
    const catalog = new CommandCatalog();
    for (let i = 0; i < 2; i++) {
      const phrase = await transcribe(short, rejectNetwork, signal, "ru");
      assert.equal(catalog.match(phrase, "ru", {})?.id, undefined);
      assert.deepEqual(catalog.match(phrase, "ru", aliases)?.step, {
        action: "open",
        text: "calculator",
      });
    }
    console.log(
      "The spoken alias matched twice and had no effect when removed.",
    );
    console.log(
      "GigaAM v4 E2E-RNN-T recognized the Russian FLEURS sample and two clips in",
      Date.now() - start,
      "ms using the packaged CPU helper.",
    );
  } finally {
    engine.close();
    usePackagedWhisper(null);
  }
}
async function check() {
  const args = process.argv.slice(2);
  const full = args.includes("--catalog");
  if (full && (args.includes("--sample") || process.platform !== "win32"))
    throw Error(
      "Use --catalog on Windows with a local Russian speech synthesis voice.",
    );
  const folder = args.find((arg) => !["--sample", "--catalog"].includes(arg));
  const engine = new GigaAM(
    resolve(
      folder || "vendor/gigaam/" + require("../app/local-files").target(),
    ),
  );
  assert.ok(engine.available());
  if (args.includes("--sample") || process.platform !== "win32")
    return checkSample(engine);
  const catalog = new CommandCatalog();
  const cases =
    full &&
    catalog
      .list({}, true)
      .map(({ id, voiceExample, title }) => [
        (voiceExample || title) + ".",
        id,
      ]);
  const clips = synthetic(full ? cases.map(([phrase]) => phrase) : undefined);
  const blocked = () => {
    throw Error("Network disabled");
  };
  const signal = AbortSignal.timeout(full ? 600000 : 180000);
  const aliases = {
    "close.chrome": ["Закончи просмотр"],
    "open.calculator": ["Моя считалка"],
  };
  const mismatches = [];
  usePackagedWhisper(null, () => engine);
  try {
    await ready("whisper", blocked, signal, "ru");
    let max = 0;
    for (const [index, pcm] of clips.entries()) {
      const start = Date.now();
      const text = await transcribe(wave(pcm, 16000), blocked, signal, "ru");
      max = Math.max(max, Date.now() - start);
      const sample = full
        ? cases[index % cases.length]
        : voiceCommands[(index % phrasesPerVoice) - 33];
      if (sample) {
        const got = incompleteWindowCommand(text)
          ? "clarify"
          : commandHelp(text)
            ? "help"
            : catalog.match(text, "auto", full ? undefined : aliases)?.id;
        if (got !== sample[1])
          mismatches.push({
            phrase: sample[0],
            expected: sample[1],
            text,
            got,
          });
        continue;
      }
      switch (index % phrasesPerVoice) {
        case 0:
          assert.deepEqual(
            local(text, "ru"),
            { action: "open", text: "chrome" },
            text,
          );
          break;
        case 1:
          assert.deepEqual(
            local(text, "ru"),
            { action: "open", text: "calculator" },
            text,
          );
          break;
        case 2:
          assert.equal(calculate(text, "ru")?.value, "255", text);
          break;
        case 3:
          assert.equal(calculate(text, "ru")?.value, "56", text);
          break;
        case 4:
          assert.match(text, /цвета.*слева направо/i);
          break;
        case 5:
          assert.deepEqual(
            local(text, "ru"),
            { action: "press", text: "primary+t" },
            text,
          );
          break;
        case 6:
          assert.equal(stopPhrase(text), true, text);
          break;
        case 7:
          assert.deepEqual(
            screenCommand(text),
            { index: 1, describe: false },
            text,
          );
          break;
        case 8:
          assert.deepEqual(
            screenCommand(text),
            { main: true, describe: false },
            text,
          );
          break;
        case 9:
          assert.equal(calculate(text, "ru")?.inCalculator, true, text);
          assert.equal(calculate(text, "ru").value, "29", text);
          break;
        case 10:
          assert.equal(numberCommand(text, false, "ru"), "show", text);
          break;
        case 11:
          assert.equal(numberCommand(text, true, "ru"), 7, text);
          break;
        case 17:
        case 18:
          assert.deepEqual(
            local(text, "auto"),
            {
              action: "open",
              text: index % phrasesPerVoice === 17 ? "notepad" : "calculator",
            },
            text,
          );
          break;
        case 20:
          assert.deepEqual(
            numberCommand(text, false, "ru"),
            { button: "сохранить" },
            text,
          );
          break;
        case 21:
        case 22:
        case 23:
        case 24:
        case 25:
        case 29:
        case 30:
        case 31:
        case 32: {
          const expected = {
            21: { edge: "left" },
            22: { edge: "right" },
            23: { index: 1 },
            24: { resolution: [3840, 2160] },
            25: { resolution: [1920, 1080] },
            29: { secondary: true },
            30: { index: 1 },
            31: { edge: "top" },
            32: { edge: "bottom" },
          }[index % phrasesPerVoice];
          assert.deepEqual(
            screenCommand(text),
            { ...expected, describe: false },
            text,
          );
          break;
        }
        case 26:
        case 27:
        case 28: {
          const name = ["chrome", "calculator", "new chrome window"][
            (index % phrasesPerVoice) - 26
          ];
          assert.deepEqual(
            local(text, "auto"),
            { action: "open", text: name },
            text,
          );
          break;
        }
        default: {
          const [action, app] = {
            12: ["minimize", "calculator"],
            13: ["maximize", "calculator"],
            14: ["restore", "calculator"],
            15: ["minimize", "chrome"],
            16: ["maximize", "chrome"],
            19: ["maximize"],
          }[index % phrasesPerVoice];
          assert.deepEqual(windowCommand(text, "auto"), { action, app }, text);
        }
      }
    }
    if (full)
      console.log(
        "Catalog actions",
        cases.length,
        "voices",
        clips.length / cases.length,
        "matches",
        clips.length - mismatches.length,
        "of",
        clips.length,
      );
    assert.deepEqual(mismatches, []);
    console.log(
      "GigaAM v4 E2E-RNN-T passed",
      clips.length,
      "synthetic clips. Longest inference",
      max,
      "ms.",
    );
  } finally {
    engine.close();
    usePackagedWhisper(null);
  }
}
if (require.main === module)
  check().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { synthetic };
