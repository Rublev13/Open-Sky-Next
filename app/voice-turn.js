// An explicit stop is local only. Do not match dictated text, negation,
// a partial transcript, a model reply or a longer command.
function stopPhrase(text) {
  return /^(?:стоп|остановись|перестань слушать|выключи микрофон|хватит слушать|stop|stop listening|turn off the microphone)$/iu.test(
    text
      .trim()
      .replace(/[.!?]+$/, "")
      .trim(),
  );
}

// These messages describe a turn, not the state of the microphone. Never
// put provider error details, paths or model output into a retry button.
function listeningNote(reason, language, fallback) {
  const ru = language === "ru";
  let note;
  if (/^Windows couldn’t capture this screen/.test(reason))
    note = ru
      ? "Windows не удалось получить изображение. Проверьте разрешение на захват экрана."
      : "Windows couldn't capture this screen. Check screen capture permissions.";
  else if (
    /no visible effect|Waiting for a new screen|No second click/.test(reason)
  )
    note = ru
      ? "Не вижу изменения. Не повторяю действие."
      : "I couldn't verify the change. I won't repeat the action.";
  else if (/You requested only one click/.test(reason))
    note = ru
      ? "Вы попросили одно нажатие. Дополнительные действия отменены."
      : "You asked for one click. I cancelled the extra actions.";
  else if (/You took control|Action cancelled|Cancelled/.test(reason))
    note = ru ? "Действие отменено." : "Action cancelled.";
  else if (/Select a browser tab first/.test(reason))
    note = ru
      ? "Сначала выберите вкладку браузера."
      : "Select a browser tab first.";
  else if (/Select a document editor first/.test(reason))
    note = ru
      ? "Сначала выберите окно редактора документов."
      : "Select a document editor first.";
  else if (/target changed|window|shared screen|pointer moved/.test(reason))
    note = ru
      ? "Не удалось определить нужное окно. Выберите его и повторите команду."
      : "I couldn't confirm the target. Select the window and ask again.";
  else if (/GigaAM|transcri|Whisper/i.test(reason))
    note = ru
      ? "Не удалось распознать речь. Повторите команду."
      : "I couldn't recognize that. Try saying it again.";
  else if (
    /was not found in a standard Windows installation|Could not open Google Chrome/.test(
      reason,
    )
  )
    note = ru
      ? "Не удалось открыть приложение. Проверьте его установку."
      : "I couldn't open that app. Check its installation.";
  else if (/^Paused/.test(reason))
    note = ru
      ? "Не удалось безопасно завершить действие."
      : "I couldn't finish that action safely.";
  else
    note =
      fallback ||
      (ru
        ? "Не удалось выполнить команду."
        : "I couldn't finish that request.");
  return note + (ru ? " Слушаю следующую команду." : " I'm listening.");
}
// This only governs recovery inside an existing voice session. Opening a
// microphone and returning from Settings require separate permission checks.
function keepsSession(speech, provider, platform = process.platform) {
  return (
    !!speech &&
    (typeof speech.recognize === "function" ||
      (platform === "win32" && provider === "chatgpt"))
  );
}

module.exports = { stopPhrase, listeningNote, keepsSession };
