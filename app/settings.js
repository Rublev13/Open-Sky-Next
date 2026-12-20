// Settings, one page at a time inside the bar. Changes apply at once. If one
// can't be saved, the control goes back and the page says why.
let page = "";
const here = () =>
  tr(
    prefs.platform === "darwin"
      ? "this Mac"
      : prefs.platform === "win32"
        ? "this PC"
        : "this computer",
  );
const set = async (name, value) =>
  applyPrefs(await sky.invoke("set", name, value));
// Run something from a page and show its problem there, not over it.
const attempt = (fn) => async (value) => {
  $("settings").querySelector(".problem")?.remove();
  try {
    await fn(value);
  } catch (error) {
    const text = tr(reason(error));
    $("settings").append(h("p.problem", { role: "alert" }, text));
    throw error;
  }
};
const quietly = (fn) => (value) => attempt(fn)(value).catch(() => {});
const languageName = (id) => {
  const entry = prefs.languages.find((l) => l.id === id);
  return entry?.native || entry?.label || tr("Automatic");
};
const askNames = {
  matters: "Moving, sending, buying, deleting",
  all: "Every click and keystroke",
  never: "Never asks",
};
function accessRows() {
  const { input, screen, mic } = prefs.permissions;
  const fix = (action) => () =>
    prefs.platform === "darwin" && action !== "mic"
      ? sky.invoke("openSetup", "access").catch(fail)
      : sky.invoke("permissions", action).then(watchAccess, fail);
  const rows = [];
  const add = (title, detail, state, action) => {
    const off = ["allow", "settings", "help", "restricted"].includes(state);
    rows.push({
      off,
      node: off
        ? h(
            "button.ln",
            { onclick: fix(action), disabled: state === "restricted" },
            h("span.st.no"),
            words(
              title,
              state === "restricted"
                ? tr("Turned off by whoever manages this computer")
                : detail,
            ),
            h(
              "span.r",
              null,
              h(
                "span.btn.sec.sm",
                null,
                tr(state === "help" ? "Help" : "Turn on"),
              ),
            ),
          )
        : row(title, detail, tr("On"), "ok"),
    });
  };
  if (prefs.voice) add(tr("Microphone"), tr("To hear you"), mic, "mic");
  if (prefs.platform === "win32") return rows;
  const action = prefs.platform === "linux" ? "help" : "input";
  add(
    tr("Click and type"),
    tr("Only when you ask for something"),
    input,
    action,
  );
  add(
    tr("See your screen"),
    tr("To find the right button"),
    screen,
    prefs.platform === "linux" ? "help" : "screen",
  );
  return rows;
}
// Access changes in System Settings. Notice when people come back.
async function watchAccess() {
  applyPrefs(await sky.invoke("settings"));
}
window.addEventListener("focus", () => {
  if (page === "access" || page === "main") watchAccess().catch(() => {});
});

function aiLine() {
  if (!prefs.configured) return tr("Not set up yet");
  const name = modelName(prefs.model);
  return tr(serviceName(prefs.provider)) + (name ? ", " + name : "");
}
function aiStatus() {
  const id = prefs.provider;
  if (id === "chatgpt") return tr("Signed in");
  if (["here", "ollama", "studio", "minicpm"].includes(id))
    return tr("On {computer}", { computer: here() });
  const saved = prefs.credentials[id];
  if (id === "custom") return prefs.customBaseUrl;
  return saved?.env
    ? tr("Key from {variable}", { variable: saved.env })
    : tr("Key saved on {computer}", { computer: here() });
}
// Where the sound goes. Only ChatGPT works both ways without a live
// conversation, so only there it's a choice.
function hearing() {
  const computer = { computer: here() };
  if (prefs.provider !== "chatgpt")
    return tip(
      prefs.hears === "ai"
        ? tr("{service} hears you directly while you talk.", {
            service: tr(serviceName(prefs.provider)),
          })
        : tr(
            "Speech is turned into text on {computer}. The sound is never saved or sent.",
            computer,
          ),
    );
  return (
    prefs.voice &&
    toggles(
      tr("Turn speech into text on {computer}", computer),
      tr(
        prefs.hears === "here"
          ? "The sound is never saved or sent"
          : "Off. ChatGPT hears you directly.",
      ),
      prefs.hears === "here",
      attempt((on) => set("localVoice", on)),
    )
  );
}
const connect = async (connection, model) => {
  const saved = await sky.invoke("connect", { connection, model });
  if (saved) applyPrefs(saved);
  return saved;
};

// Identify the destination even when a model or permission changes the rows.
const section = (name, title, detail, props) =>
  opens(title, detail, () => go(name), { ...props, "data-page": name });

// Keep the search, scroll position and focused command on return from editing.
let commandQuery = "",
  commandFilter = "all",
  selectedCommand,
  commandTop = 0;
const searchWords = (text) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/хром[ае]?/gu, "chrome")
    .replace(/гугл/gu, "google")
    .replace(/телеграмм?/gu, "telegram")
    .replace(/фа[йе]рфокс/gu, "firefox")
    .replace(/эдж/gu, "edge")
    .replace(/(?:фулл? эйч ди|fullhd)/gu, "full hd")
    .replace(/4\s*к/gu, "4k")
    .replace(/[.!?]/g, "")
    .trim();

const pages = {
  main() {
    const off = accessRows().some((r) => r.off);
    const places =
      prefs.platform === "darwin" ? ["Menu bar", "Dock"] : ["Tray", "Taskbar"];
    return [
      section("ai", tr("Your AI"), aiLine()),
      section(
        "voice",
        tr("Voice"),
        !prefs.voice
          ? tr("Off")
          : prefs.hears === "ai"
            ? tr("Heard by {service}", {
                service: tr(serviceName(prefs.provider)),
              })
            : tr("Turned into text on {computer}", { computer: here() }),
      ),
      section(
        "commands",
        tr("Commands"),
        tr("Find an action or name it yourself"),
      ),
      section("ask", tr("Ask before"), tr(askNames[prefs.reviewMode])),
      section(
        "access",
        tr("Access"),
        tr(off ? "Something is off" : "Everything is on"),
        { warn: off },
      ),
      section(
        "shortcut",
        tr("Shortcut"),
        prefs.shortcutKeys.join(" ") || tr("Not set"),
        { warn: !prefs.shortcutKeys.length && !prefs.shortcutFixed },
      ),
      prefs.platform !== "linux" &&
        row(
          tr("Show Open Sky Next in"),
          "",
          segments(
            tr("Show Open Sky Next in"),
            [
              ["bar", tr(places[0])],
              ["dock", tr(places[1])],
              ["both", tr("Both")],
            ],
            prefs.show,
            attempt((value) => set("show", value)),
          ),
        ),
      prefs.startAtLoginAvailable &&
        toggles(
          tr("Open at login"),
          "",
          prefs.startAtLogin,
          attempt((on) => sky.invoke("startAtLogin", on).then(applyPrefs)),
        ),
      section("more", tr("More"), "", {
        value: tr("Version {version}", { version: prefs.version }),
      }),
    ];
  },
  ai() {
    const service = serviceFor(prefs.provider);
    const chat = prefs.provider === "chatgpt";
    const list = chat
      ? chatModels.map((m) => ({ ...m, connection: "chatgpt" }))
      : (service?.models || []).filter((m) => !m.live || m.id === prefs.model);
    const current = prefs.provider + " " + prefs.model;
    const key = (m) => m.connection + " " + m.id;
    if (prefs.model && !list.some((m) => key(m) === current))
      list.push({
        connection: prefs.provider,
        id: prefs.model,
        name: modelName(prefs.model),
        detail: tr("The one you chose"),
      });
    const pair = livePair(prefs.provider);
    const live = isLive(prefs.provider);
    const name = tr(serviceName(prefs.provider));
    return [
      section(
        "switch",
        name,
        prefs.configured ? aiStatus() : tr("Not set up yet"),
        { value: tr("Switch") },
      ),
      list.length > 0 && h(".lab", null, tr("Model")),
      list.length > 0 &&
        choices(
          tr("Model"),
          list.map((m, i) => ({
            value: key(m),
            title: m.name,
            detail: tr(m.detail),
            badge: !i && list.length > 1 && !live && tr("Suggested"),
          })),
          current,
          attempt((value) => {
            const at = value.indexOf(" ");
            return connect(value.slice(0, at), value.slice(at + 1));
          }),
        ),
      (chat ||
        browsable.includes(prefs.provider) ||
        ["custom", "ollama"].includes(prefs.provider)) &&
        section("models", tr("More models"), ""),
      prefs.provider === "custom" &&
        toggles(
          tr("Disable model thinking"),
          tr("For compatible Qwen servers"),
          prefs.disableThinking,
          attempt((on) => set("disableThinking", on)),
        ),
      chat &&
        row(
          tr("Speed"),
          tr("Fast uses more of your plan"),
          segments(
            tr("Speed"),
            [
              ["", tr("Normal")],
              ["priority", tr("Fast")],
            ],
            prefs.speed === "ultrafast" ? "priority" : prefs.speed,
            attempt((value) => set("speed", value)),
          ),
        ),
      pair &&
        toggles(
          tr("Live conversation"),
          live
            ? tr("Your voice and screen go to {service} while you talk", {
                service: name,
              })
            : tr("Follows along as you talk. Costs more."),
          live,
          attempt((on) => {
            const next = on ? pair.live : pair.quiet;
            return connect(next.connection, next.id);
          }),
        ),
    ];
  },
  models() {
    const list = h("div", null, tip(tr("Looking…")));
    const find = h("input.find", {
      placeholder: tr("Search models"),
      "aria-label": tr("Search models"),
    });
    sky.invoke("models").then(
      (models) => {
        find.oninput = () => {
          const query = find.value.trim().toLowerCase();
          const shown = models
            .filter((m) => m.id.toLowerCase().includes(query))
            .slice(0, 60);
          list.replaceChildren(
            shown.length
              ? choices(
                  tr("Model"),
                  shown.map((m) => ({
                    value: m.id,
                    title: modelName(m.id),
                    detail: modelName(m.id) === m.id ? "" : m.id,
                  })),
                  prefs.model,
                  attempt(async (id) => {
                    if (await connect(prefs.provider, id)) go("ai");
                  }),
                )
              : tip(tr("Nothing found. Only models that can see are listed.")),
          );
        };
        find.oninput();
      },
      (error) => list.replaceChildren(tip(tr(reason(error)), "warn")),
    );
    return [find, list];
  },
  switch() {
    const setup = (step) => () => sky.invoke("openSetup", step).catch(fail);
    // Recheck stored keys in the main process. The renderer only knows
    // whether one exists, never the secret itself.
    const saved = services.flatMap((service) => {
      const option = service.models.find((m) => !m.live) || service.models[0];
      const id = option.connection;
      const key = prefs.credentials[id];
      if (serviceFor(prefs.provider) === service || !(key?.saved || key?.env))
        return [];
      const model = prefs.models[id] || option.id;
      return [
        opens(
          service.name,
          modelName(model),
          quietly(async () => {
            if (await connect(id, model)) go("ai");
          }),
        ),
      ];
    });
    return [
      ...saved,
      opens("ChatGPT", tr("Uses the plan you already have"), setup("chatgpt")),
      opens(
        tr("On {computer}", { computer: here() }),
        tr("Private and free. One 1.9 GB download."),
        setup("local"),
      ),
      opens(
        tr("API key"),
        tr("OpenAI, Google, OpenRouter, Vercel and more"),
        setup("key"),
      ),
      opens(
        tr("Your own server"),
        tr("On your network or online"),
        setup("server"),
      ),
      opens(
        "Claude Code · Gemini · Antigravity",
        "MCP · " + tr("Open the guide"),
        () =>
          sky
            .invoke(
              "openLink",
              "https://github.com/Rublev13/Open-Sky-Next/blob/main/docs/clients.md",
            )
            .catch(fail),
      ),
      tip(tr("Your current AI stays connected until the new one works.")),
    ];
  },
  voice() {
    return [
      toggles(
        tr("Voice"),
        tr(prefs.voice ? "Say it instead of typing" : "You can still type"),
        prefs.voice,
        attempt((on) => set("voice", on)),
      ),
      section("language", tr("Language"), languageName(prefs.language)),
      prefs.voice &&
        prefs.hasGigaAM &&
        prefs.hears === "here" &&
        toggles(
          "GigaAM v4 E2E-RNN-T",
          prefs.gigaam ? "RU · EN · Q8_0 · 243 MB" : "Whisper",
          prefs.gigaam,
          attempt((on) => set("gigaam", on)),
        ),
      prefs.voice &&
        toggles(
          tr("Start listening when Open Sky Next opens"),
          prefs.hears === "ai" &&
            tr(
              "Your voice and screen go to {service} until you stop. This can cost money.",
              { service: tr(serviceName(prefs.provider)) },
            ),
          prefs.autoListen,
          attempt((on) => set("autoListen", on)),
        ),
      hearing(),
      prefs.voice &&
        prefs.provider === "gemini" &&
        toggles(
          tr("Play Gemini Live replies"),
          tr("Use headphones. Confirm actions with a click or keys."),
          prefs.playVoice,
          attempt((on) => set("playVoice", on)),
        ),
      prefs.voice &&
        (prefs.hears === "here" || prefs.provider === "chatgpt") &&
        toggles(
          tr("Wait longer for speech"),
          tr("Give me time to finish a sentence"),
          prefs.longPauses,
          attempt((on) => set("longPauses", on)),
        ),
      prefs.voice &&
        prefs.hears === "here" &&
        prefs.packagedVoice &&
        prefs.onboarded &&
        opens(
          tr("Test my microphone"),
          tr("Local only. No desktop actions."),
          () => {
            closeSettings();
            sky.invoke("openSetup", "voice").catch(fail);
          },
        ),
    ];
  },
  language() {
    const find = h("input.find", {
      placeholder: tr("Search {count} languages", {
        count: prefs.languages.length,
      }),
      "aria-label": tr("Search languages"),
    });
    const list = h("div");
    const all = [
      {
        value: "auto",
        title: tr("Automatic"),
        detail: tr("Switches as you do"),
        badge: tr("Suggested"),
      },
      ...prefs.languages.map((l) => ({
        value: l.id,
        title: l.native || l.label,
        detail:
          l.whisper === false && prefs.hears === "here"
            ? tr("Typing only")
            : l.native && l.native !== l.label
              ? l.label
              : "",
      })),
    ];
    find.oninput = () => {
      const query = find.value.trim().toLowerCase();
      const shown = all.filter(
        (l) =>
          // Some have no name on this computer. A search by code finds them.
          (query || l.title !== l.value) &&
          (l.value + " " + l.title + " " + l.detail)
            .toLowerCase()
            .includes(query),
      );
      list.replaceChildren(
        shown.length
          ? choices(
              tr("Language"),
              shown,
              prefs.language,
              attempt((id) => set("language", id)),
            )
          : tip(tr("No language with that name.")),
      );
    };
    find.oninput();
    return [find, list];
  },
  ask() {
    const never = prefs.reviewMode === "never";
    return [
      choices(
        tr("Ask before"),
        [
          {
            value: "matters",
            title: tr("Only when it matters"),
            detail: tr("Moving, sending, buying, deleting or recording."),
            badge: tr("Suggested"),
          },
          {
            value: "all",
            title: tr("Every click and keystroke"),
            detail: tr("Slower. You approve each step."),
          },
          {
            value: "never",
            title: tr("Never"),
            detail: tr("Open Sky Next acts without checking with you."),
          },
        ],
        prefs.reviewMode,
        attempt((mode) => set("reviewMode", mode)),
      ),
      tip(
        tr(
          never
            ? "A wrong click could send, buy or delete something. Stop still works at any time."
            : "You can always say or press Stop.",
        ),
        never && "warn",
      ),
    ];
  },
  access() {
    const note = tip(tr("The test stays on {computer}.", { computer: here() }));
    const test = btn("sec", tr("Test everything"), async () => {
      test.disabled = true;
      test.textContent = tr("Testing…");
      try {
        prefs.permissions = await sky.invoke("testAccess");
        note.textContent = tr("Tested just now. Everything works.");
        note.className = "tip ok";
      } catch (error) {
        note.textContent = tr(reason(error));
        note.className = "tip warn";
      } finally {
        test.disabled = false;
        test.textContent = tr("Test everything");
      }
    });
    return [...accessRows().map((r) => r.node), note, two(test)];
  },
  shortcut() {
    if (prefs.shortcutFixed)
      return [
        tip(
          tr(
            "Your desktop doesn’t let apps set this. Add a shortcut in its keyboard settings that opens Open Sky Next.",
          ),
        ),
      ];
    return [
      caps(prefs.shortcutKeys),
      tip(tr("Opens and hides Open Sky Next from any app.")),
      two(btn("sec", tr("Change"), () => recordShortcut())),
    ];
  },
  more() {
    return [
      section(
        "instructions",
        tr("Instructions"),
        tr("How Open Sky Next should work with you"),
      ),
      prefs.screens?.length > 0 &&
        h(".lab", null, tr("Screen to share until you quit")),
      prefs.screens?.length > 0 &&
        choices(
          tr("Screen to share until you quit"),
          prefs.screens.map(({ id, main, label, width, height, scale }, i) => ({
            value: id,
            title: main
              ? tr("Main screen")
              : tr("Screen {number}", { number: i + 1 }),
            detail: [width + " × " + height, scale && scale + "%", label]
              .filter(Boolean)
              .join(" · "),
          })),
          prefs.screens.find((s) => s.selected)?.id,
          attempt((id) => set("workScreen", id)),
        ),
      // Linux shares the pointer, so movement there can pause a task.
      prefs.platform === "linux" &&
        row(
          tr("Pause when I move the mouse"),
          "",
          segments(
            tr("Pause when I move the mouse"),
            [
              ["sensitive", tr("Easily")],
              ["standard", tr("Normal")],
              ["controller", tr("Less")],
            ],
            prefs.pointerMode,
            attempt((mode) => set("pointerMode", mode)),
          ),
        ),
      toggles(
        tr("Slower mouse"),
        tr("So you can follow along"),
        prefs.slow,
        attempt((on) => set("slow", on)),
      ),
      prefs.controlNames &&
        prefs.provider !== "minicpm" &&
        toggles(
          tr("Share button names"),
          tr("Helps your AI find things. Names can include private text."),
          prefs.shareControls,
          attempt((on) => set("shareControls", on)),
        ),
      section("updates", tr("Updates"), ""),
      opens(tr("Set up again"), "", () =>
        sky.invoke("openSetup", "welcome").catch(fail),
      ),
    ];
  },
  commands() {
    const find = h("input.find", {
      placeholder: tr("Search commands and phrases"),
      "aria-label": tr("Search commands and phrases"),
      maxlength: 100,
      dir: "auto",
      autocomplete: "off",
      spellcheck: "false",
    });
    find.value = commandQuery;
    const list = h(".command-list", {
      "aria-label": tr("Commands"),
      role: "region",
    });
    const message = h("p.tip", { role: "status" });
    const rows = prefs.commandList.map((c) => [
      c,
      searchWords(
        [
          c.group,
          c.title,
          c.alternate,
          c.voiceExample,
          ...c.terms,
          ...c.phrases,
        ].join(" "),
      ),
    ]);
    function render() {
      const byGroup = new Map();
      const words = searchWords(commandQuery).split(/\s+/);
      for (const [command, index] of rows) {
        if (commandFilter === "mine" && !command.phrases.length) continue;
        if (!words.every((word) => index.includes(word))) continue;
        if (!byGroup.has(command.group)) byGroup.set(command.group, []);
        byGroup.get(command.group).push(command);
      }
      const nodes = [];
      for (const [group, commands] of byGroup) {
        nodes.push(h(".lab", { role: "heading", "aria-level": "2" }, group));
        for (const entry of commands)
          nodes.push(
            opens(
              entry.title,
              entry.phrases.join(" · "),
              () => {
                selectedCommand = entry;
                commandTop = list.scrollTop;
                go("commandPhrase");
              },
              {
                "data-command": entry.id,
                "data-page":
                  entry.id === selectedCommand?.id ? "commandPhrase" : null,
              },
            ),
          );
      }
      message.textContent = nodes.length
        ? tr("Choose a command to give it your own phrases.")
        : commandFilter === "mine" && !commandQuery
          ? tr("Choose a command in All to add your first phrase.")
          : tr("No commands found. Try a shorter search.");
      if (commandFilter === "all" && !commandQuery)
        nodes.push(
          h(".lab", null, tr("What you can say")),
          ...pages.commandExamples(),
        );
      list.replaceChildren(...nodes);
      list.scrollTop = 0;
    }
    find.oninput = () => {
      commandQuery = find.value;
      render();
    };
    find.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === "ArrowDown" || e.key === "Enter") {
        e.preventDefault();
        list.querySelector("button")?.focus();
      }
    };
    const filters = segments(
      tr("Show"),
      [
        ["all", tr("All")],
        ["mine", tr("My phrases")],
      ],
      commandFilter,
      (value) => {
        commandFilter = value;
        render();
      },
    );
    render();
    return [find, row(tr("Show"), "", filters), message, list];
  },
  commandPhrase() {
    const item = selectedCommand;
    const area = h("textarea.area", {
      "aria-label": tr("My phrases"),
      dir: "auto",
      maxlength: 400,
      spellcheck: "false",
      placeholder: tr("Write a phrase you would say aloud"),
    });
    area.defaultValue = item.phrases.join("\n");
    const info = tip(
      tr(
        "Saved on this computer. Remove all lines and save to clear your phrases.",
      ),
    );
    const error = h("p.tip.warn", { role: "alert", hidden: true });
    const save = btn("pri", tr("Save"), async () => {
      if (save.disabled) return;
      save.disabled = true;
      area.readOnly = true;
      try {
        const phrases = area.value
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        await set("commandPhrases", { id: item.id, phrases });
        if (page === "commandPhrase" && area.isConnected) go("commands");
      } catch (e) {
        area.readOnly = false;
        info.hidden = true;
        error.hidden = false;
        error.textContent = tr(reason(e));
        area.setAttribute("aria-invalid", "true");
        area.focus();
      }
    });
    area.oninput = () => {
      error.hidden = true;
      info.hidden = false;
      area.removeAttribute("aria-invalid");
      save.disabled = false;
    };
    const example = item.voiceExample
      ? tr("You can also say “{phrase}”.", { phrase: item.voiceExample })
      : "";
    const detail = item.id.startsWith("close.")
      ? [tr("Closes one window on the selected screen."), example]
          .filter(Boolean)
          .join(" ")
      : item.scope === "browser"
        ? tr("Select a browser tab first.")
        : item.scope === "document"
          ? tr("Select a document editor first.")
          : example || item.alternate;
    return [
      row(item.title, detail, ""),
      h(".lab", null, tr("Up to five phrases, one per line")),
      area,
      info,
      error,
      two(
        btn("sec", tr("Cancel"), () => go("commands")),
        save,
      ),
    ];
  },
  commandExamples() {
    const own = prefs.languages.find((l) => l.id === prefs.language)?.examples;
    return [
      h(
        ".cmds",
        null,
        ...[
          ...(own && prefs.language !== "en"
            ? own.map((text) => ["“" + text + "”", ""])
            : []),
          ["“Scroll down”", "Any page"],
          ["“Open Calculator”", "Any app"],
          ["“Press Command A”", "Any keys"],
          ["“Type Hello”", "Where you’re typing"],
          ["“Show numbers”", "Then “Click 6”"],
          ["“Point to the Search button”", ""],
          ["“Take a screenshot”", "To the clipboard"],
          ["“Record 10”", "Seconds of video"],
        ].map(([say, what]) =>
          h("div", null, h("bdi", null, say), h("span", null, tr(what))),
        ),
      ),
      tip(tr("These happen right away, without your AI.")),
    ];
  },
  instructions() {
    const area = h("textarea.area", {
      "aria-label": tr("Instructions"),
      placeholder: tr("For example: use metric units, and keep emails short."),
      maxlength: 3000,
      dir: "auto",
    });
    area.value = prefs.preferences;
    return [
      area,
      tip(
        tr("Sent to {service} with your requests. Don’t put passwords here.", {
          service: tr(serviceName(prefs.provider)),
        }),
      ),
      two(
        btn(
          "pri",
          tr("Save"),
          quietly(async () => {
            await set("preferences", area.value);
            go("more");
          }),
        ),
      ),
    ];
  },
  updates() {
    return [
      row("Open Sky Next " + prefs.version, prefs.updateProgress, ""),
      prefs.packaged &&
        toggles(
          tr(prefs.updatesItself ? "Update automatically" : "Check every day"),
          "",
          prefs.automaticUpdates,
          attempt((on) => set("automaticUpdates", on)),
        ),
      two(
        btn(
          "sec",
          tr("Check now"),
          quietly(() => sky.invoke("checkUpdates")),
        ),
      ),
    ];
  },
};
const titles = {
  ai: ["Your AI", "main"],
  models: ["More models", "ai"],
  switch: ["Switch AI", "ai"],
  voice: ["Voice", "main"],
  language: ["Language", "voice"],
  ask: ["Ask before", "main"],
  access: ["Access", "main"],
  shortcut: ["Shortcut", "main"],
  more: ["More", "main"],
  commands: ["Commands", "main"],
  commandPhrase: ["My phrases", "commands"],
  instructions: ["Instructions", "more"],
  updates: ["Updates", "more"],
};

let recording;
function stopRecording(action = "cancel") {
  if (!recording) return;
  recording = null;
  window.removeEventListener("keydown", onShortcutKey, true);
  // Leaving the page resumes the old shortcut. A change registers its own.
  if (action === "cancel") sky.invoke("shortcut", "cancel").catch(fail);
}
// Electron's names for the keys. The physical key counts, so the shortcut
// stays the same on every keyboard layout.
function keyOf({ code }) {
  if (code === "Space") return "Space";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  return {
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Enter: "Enter",
    Tab: "Tab",
  }[code];
}
async function onShortcutKey(event) {
  event.preventDefault();
  event.stopPropagation();
  if (event.code === "Escape") return go("shortcut");
  const key = keyOf(event);
  if (!key || event.repeat) return;
  const held = [
    event.metaKey && (prefs.platform === "darwin" ? "Command" : "Super"),
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
  ].filter(Boolean);
  stopRecording("change");
  const result = await sky
    .invoke("shortcut", "change", [...held, key].join("+"))
    .catch(() => ({ error: "unsuitable" }));
  if (!result?.error) return go("shortcut");
  const owner =
    result.owner === "input"
      ? tr("switching keyboards")
      : result.owner === "system" || !result.owner
        ? ""
        : result.owner;
  draw1(
    "Shortcut",
    "shortcut",
    result.keys?.length ? caps(result.keys) : caps([]),
    tip(
      result.error === "unsuitable"
        ? tr(
            prefs.platform === "darwin"
              ? "Hold Control, Option or Command and press another key with it."
              : "Use Ctrl or Alt with another key.",
          )
        : owner
          ? tr("{app} already uses this one. Pick another.", { app: owner })
          : tr("Another app already uses this one. Pick another."),
      "warn",
    ),
    two(
      btn(
        "sec",
        tr("Keep {keys}", { keys: prefs.shortcutKeys.join(" ") }),
        () => go("shortcut"),
      ),
      btn("pri", tr("Try again"), () => recordShortcut()),
    ),
  );
}
async function recordShortcut() {
  if (recording) return;
  const request = (recording = sky.invoke("shortcut", "record"));
  try {
    await request;
  } catch (error) {
    if (recording !== request) return;
    recording = null;
    return fail(error);
  }
  // Back or Close may already have cancelled this particular recording.
  if (recording !== request) return;
  const box = caps([], "rec");
  box.append(tr("Press the keys you want"));
  draw1(
    "Shortcut",
    "shortcut",
    box,
    tip(
      tr(
        prefs.platform === "darwin"
          ? "Use Control, Option or Command with another key."
          : "Use Ctrl or Alt with another key.",
      ),
    ),
    two(btn("sec", tr("Cancel"), () => go("shortcut"))),
  );
  window.addEventListener("keydown", onShortcutKey, true);
}

// Draw a page under its title. The main page keeps the bar on top instead.
function draw1(title, back, ...nodes) {
  const main = !title;
  panel.classList.toggle("paged", !main);
  $("settings").replaceChildren(
    ...(main
      ? []
      : [
          h(
            ".head",
            null,
            round("", tr("Back"), "back", () => go(back)),
            h(
              "span",
              { role: "heading", "aria-level": "1", tabindex: "-1" },
              tr(title),
            ),
            round("", tr("Close"), "close", closeSettings),
          ),
        ]),
    ...nodes.flat().filter(Boolean),
  );
}
const positions = new Map();
function go(next) {
  stopRecording();
  const settings = $("settings");
  const from = page;
  if (next === "commandPhrase" && !selectedCommand) next = "commands";
  if (next === "commands" && from !== "commandPhrase") {
    commandQuery = "";
    commandFilter = "all";
    selectedCommand = undefined;
    commandTop = 0;
  }
  settings.classList.toggle("command-page", next === "commands");
  const [title, back] = titles[next] || [];
  if (back === from) positions.set(from, settings.scrollTop);
  page = next;
  draw1(title, back, pages[next]());
  const opener = settings.querySelector(`[data-page="${from}"]`);
  // Returning to the main page brings back the command bar. Fit the
  // shorter scroll area first or the browser clamps the saved position.
  refresh();
  if (next === "commands")
    settings.querySelector(".command-list").scrollTop = commandTop;
  settings.scrollTop = opener ? (positions.get(next) ?? 0) : 0;
  if (opener) {
    opener.focus({ preventScroll: true });
    const box = opener.getBoundingClientRect();
    const view = settings.getBoundingClientRect();
    if (box.top < view.top - 1 || box.bottom > view.bottom + 1)
      opener.scrollIntoView({ block: "nearest" });
    return;
  }
  // Start at the search field or the title, so Tab reaches the controls next.
  if (next === "commandPhrase") settings.querySelector("textarea").focus();
  else if (next !== "main")
    (
      settings.querySelector("input.find") ||
      settings.querySelector("[role=heading]")
    ).focus();
}
function openSettings(next = "main") {
  if (prefs?.wayland) return;
  if (prefs?.platform === "win32" && prefs.autoListen && !voice && !busy)
    sky.send("stop", "settings");
  closeSheet();
  positions.clear();
  page = "";
  $("settings").hidden = false;
  go(Object.hasOwn(titles, next) && next !== "commandPhrase" ? next : "main");
}
function closeSettings() {
  stopRecording();
  selectedCommand = undefined;
  commandQuery = "";
  $("settings").classList.remove("command-page");
  $("settings").hidden = true;
  $("settings").replaceChildren();
  panel.classList.remove("paged");
  page = "";
  refresh();
  input.focus();
  // Opening a notice can also close Settings. Let that UI settle first.
  queueMicrotask(resumeChoice);
}
function settingsBack() {
  const back = titles[page]?.[1];
  if (back) go(back);
  else closeSettings();
}
// Draw the open page again when something changed, but keep the place, what
// is being typed and the focused control.
function applyPrefs(next) {
  prefs = next;
  input.lang = prefs.language === "auto" ? "" : prefs.language;
  refresh();
  if (
    !page ||
    recording ||
    [
      "instructions",
      "models",
      "language",
      "commands",
      "commandPhrase",
    ].includes(page)
  )
    return;
  const top = $("settings").scrollTop;
  const list = () => [...$("settings").querySelectorAll("button, input")];
  const at = list().indexOf(document.activeElement);
  const [title, back] = titles[page] || [];
  draw1(title, back, pages[page]());
  $("settings").scrollTop = top;
  list()[at]?.focus({ preventScroll: true });
}

$("gear").onclick = () =>
  $("settings").hidden ? openSettings() : closeSettings();
// Clicking anywhere else closes Settings, in the bar or in another app. Not
// while that would lose something: text that isn't saved, keys being recorded
// or a permission people are turning on in the system's own settings.
function leaveSettings() {
  if ($("settings").hidden || recording) return;
  const area = $("settings").querySelector("textarea");
  if (
    area &&
    area.value !==
      (page === "commandPhrase" ? area.defaultValue : prefs.preferences)
  )
    return;
  if (page === "access" && accessRows().some((r) => r.off)) return;
  closeSettings();
}
window.addEventListener("blur", leaveSettings);
panel.addEventListener("pointerdown", ({ target }) => {
  if (!$("settings").contains(target) && !$("gear").contains(target))
    leaveSettings();
});
sky
  .invoke("settings")
  .then(async (saved) => {
    setPlatform(saved.platform);
    setUiLanguage(saved.locale);
    applyPrefs(saved);
    // A login launch stays quiet: no microphone, screen or ChatGPT process
    // until the bar is opened and the person asks.
    if (
      !saved.wayland &&
      !saved.startedAtLogin &&
      saved.onboarded &&
      !saved.autoListen &&
      saved.provider === "chatgpt"
    )
      sky.send("warm");
    settled = true;
    offer();
    await listenOnOpen();
  })
  .catch(fail);
