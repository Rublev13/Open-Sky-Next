// Opt-in Windows test. Synthesize only these fixed phrases via a local
// Windows voice. Microphone and network input are never requested.
const { execFileSync } = require("node:child_process");
const { join, resolve } = require("node:path");
const assert = require("node:assert/strict");
const { GigaAM } = require("../app/gigaam");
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
const { CommandCatalog, commandHelp } = require("../app/command-catalog");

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
  "Разверни окно.",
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
  foreach ($words in @(${phrases.map((text) => "'" + text.replaceAll("'", "''") + "'").join(",")})){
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
function synthetic() {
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
      maxBuffer: 24 * 1024 * 1024,
      timeout: 60000,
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
  assert.equal(clips.length % phrasesPerVoice, 0);
  return clips;
}
async function check() {
  const engine = new GigaAM(
    resolve(process.argv[2] || "vendor/gigaam/win-x64"),
  );
  assert.ok(engine.available());
  const clips = synthetic();
  const blocked = () => {
    throw Error("Network disabled");
  };
  const signal = AbortSignal.timeout(180000);
  const catalog = new CommandCatalog();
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
      const sample = voiceCommands[(index % phrasesPerVoice) - 33];
      if (sample) {
        const got = commandHelp(text)
          ? "help"
          : catalog.match(text, "auto", aliases)?.id;
        if (got !== sample[1])
          mismatches.push({ expected: sample[0], text, got });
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
