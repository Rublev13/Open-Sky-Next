# Contributing to Open Sky Next

[Русская документация](README.md) · [English guide](README.en.md) · [Contributors](CONTRIBUTORS.md)

Open Sky Next is an independent fork of [OpenSky](https://github.com/saadkamal/opensky). Open reports and pull requests in **Rublev13/Open-Sky-Next** for behavior observed in this fork. English and Russian are both welcome.

## What helps most

- **Report a problem.** Pick the appropriate [issue form](https://github.com/Rublev13/Open-Sky-Next/issues/new/choose). Include the version and download format, OS and architecture, display resolutions, scaling, screen layout, provider and model. Explain what you expected and what actually happened. For a speech problem include a harmless sample phrase, the language, the text shown by the microphone test and whether the same typed command works.
- **Keep reports private when necessary.** Use synthetic examples. Leave private screenshots, files, account data, keys, audio and raw logs out of public issues. Follow [SECURITY.md](SECURITY.md) for sensitive reports.
- **Help reproduce a bug.** Check [open issues](https://github.com/Rublev13/Open-Sky-Next/issues), [pull requests](https://github.com/Rublev13/Open-Sky-Next/pulls), the [test protocol](docs/verification.md) and [upstream report coverage](docs/next-issues.md). A reproducible case on a new monitor layout, OS or device is useful even without a patch.
- **Suggest a command.** Include a few natural phrases, the desktop and application they apply to, and the correct outcome when multiple windows are available. Explain when the command must decline or ask for approval.
- **Contribute a fix.** Link related issues, describe the observed cause, add a regression test and list the environments actually verified. For visible changes, follow the [design guide](DESIGN.md).

## Run a local copy

Fork the repository, clone your fork and run these commands with Node.js 24 and npm. For someone else’s PR, first review the diff, including scripts and workflow changes. Test untrusted code only in a disposable environment with no credentials or access to a personal desktop.

```sh
node scripts/check-lockfile.js
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run check
npm run smoke
npm run smoke:reduced
npm start
```

The smoke test opens real windows in an isolated profile. It uses a simulated screen and makes no model calls. Run it in a graphical session or use `xvfb-run -a npm run smoke` on a Linux CI host.

On GNOME with Wayland, also run `npm run test:gnome` after changing screen sharing. It opens the real app, asks for GNOME’s permission once and checks that sharing ends on Stop, after the permission check and when you stop while GNOME is still opening. It only draws a label and makes no model calls.

Optional integration tests contact providers. `npm run test:chatgpt` sends a fixed question and the bundled icon through your signed-in Codex account and uses some of your allowance. The [Gemini Live test](docs/latency.md#run-it-yourself) sends a changing test image, simulates desktop actions and may incur API charges.

## Find your way around

New here? Start with the [product guide](PRODUCT.md). It explains every feature, the rules it follows, what it looks like and which files are behind it. If you change how something behaves, update the guide in the same pull request.

| Area | Start here |
| --- | --- |
| Personal phrases and the command catalog | [command-catalog.js](app/command-catalog.js) and [command-reference.js](scripts/command-reference.js) |
| Verified window operations on Windows | [window-command.js](app/window-command.js) and [windows-state.js](app/windows-state.js) |
| Command recognition, tool contract and batch validation | [commands.js](app/commands.js) |
| Window lifecycle, interruption and action execution | [main.js](app/main.js) |
| Desktop drivers | [native.js](app/native.js) and [linux.js](app/linux.js) |
| Bar, settings and trusted bridge | [bar.js](app/bar.js), [settings.js](app/settings.js) and [preload.js](app/preload.js) |
| Tray, taskbar and Dock | [presence.js](app/presence.js) and [menu.js](app/menu.js) |
| Audio, speech boundaries and the packaged servers | [audio.js](app/audio.js), [speech.js](app/speech.js), [whisper.js](app/whisper.js) and [on-device.js](app/on-device.js) |
| Model sessions | [gemini.js](app/gemini.js), [gemini-wire.js](app/gemini-wire.js), [codex.js](app/codex.js), [realtime.js](app/realtime.js), [local-vision.js](app/local-vision.js), [minicpm.js](app/minicpm.js), [openai.js](app/openai.js) and [openrouter.js](app/openrouter.js) |
| Setup and provider selection | [setup-window.js](app/setup-window.js), [setup.js](app/setup.js), [ai.js](app/ai.js), [connections.js](app/connections.js), [providers.js](app/providers.js) and [permissions.js](app/permissions.js) |
| What went wrong, and the way back | [trouble.js](app/trouble.js) |
| How anything looks, reads or behaves | [DESIGN.md](DESIGN.md), then the [pictures](design/SCREENS.md) and [components](design/COMPONENTS.md) |
| Icons and banner | Edit the icon’s SVG or the [website](docs/index.html), then run `npm run assets` |

## Change how Open Sky Next looks

Read [DESIGN.md](DESIGN.md) first. It applies to every window, menu, message and label, including ones written by a coding agent.

1. Draw the change in [the prototype](design/prototype.html), with the screens for “no” and “it failed”.
2. Add its name to [FLOWS.md](design/FLOWS.md), and update [COMPONENTS.md](design/COMPONENTS.md) if a part changed.
3. Run `npm run design`, then `npm run design:screens -- <name>` in a graphical session to photograph it.
4. Build it in the app with the names in `app/tokens.css`. `npm run check` fails on new raw colors, text sizes and corners.

If you’re changing a rule or a token, send that on its own and say what it fixes.

## Before opening a pull request

- Keep the PR focused. Link the issue if there is one. For fixes, add a regression test that fails on the old behavior and passes with the change. If you need real hardware, give exact manual steps and results.
- Describe what changed, which OS you tried it on and what you couldn’t test. Call out new dependencies, permissions and network destinations.
- Keep built-in commands independent of the model. If you measured a speedup, include the machine, sample count, timing boundaries and whether the app or model connection was already running.
- Validate the whole batch before acting on the desktop. Check for cancellation after asynchronous work. Never pass a model-generated command to a shell.
- Keep credentials in the main process. Use synthetic images, simulated connections and harmless sample text in tests.
- Format changed code with Prettier and run `npm run check`. Run `npm run smoke` for desktop changes. For dependency or packaging changes, also run `npm run audit:deps` and `npm run pack -- --publish never` without signing credentials and inspect the unpacked app.
- Check the [security review cases](SECURITY.md#reviewing-contributions) for your change. If a check is unavailable, explain what still needs testing. For docs-only changes, check links and examples.

## Update the screenshots and artwork

The Open Sky Next catalog screenshots come from the Electron smoke test with `SKY_TEST_IMAGES` set to an output directory. Review the files for private data. Run `npm run screenshots` in a graphical session to capture the inherited gallery. It uses sample data and captures only Open Sky Next’s own windows. Run `npm run demo-previews` to rebuild both README play buttons from the clean video posters. Set the durations in [the preview script](scripts/demo-previews.js) when replacing a demo. Run `node scripts/shopping-gif.js` with FFmpeg and Arial installed to rebuild the README animation from the published shopping video. Run `npm run assets` in a graphical session after changing the icon or the website’s opening view. It redraws the app icons, the README banner and the [social card](docs/social.png). On your fork, upload the card under **Settings → General → Social preview**.

## Update the engineering post

Edit the [article](docs/inside-opensky/README.md) and run `npm run post` to rebuild its GitHub Pages copy and charts. The interactive figure reads the [recorded points](docs/benchmarks/README.md) at build time. Check the medians and targets offline with `npm run results`. For a new benchmark, save the original responses and record any scoring corrections separately.

## Package a build

Use Node.js 24 and a native machine for the target architecture. Each build uses Git, CMake and a C++ toolchain. Install Xcode Command Line Tools on macOS, Visual Studio Build Tools with the C++ workload on Windows, or `build-essential` and CMake on Ubuntu. Revisions are pinned in [whisper.js](scripts/whisper.js), [llama.js](scripts/llama.js) and [gigaam.js](scripts/gigaam.js). All packages contain both speech engines, their weights and the llama server. The app downloads Qwen weights when the user chooses the on-device model.

Run `npm run audit:deps` and the tests above. `npm run pack -- --publish never` prepares a development build. To build manual packages run one of these commands on its matching host.

| Command | Artifacts |
| --- | --- |
| `npm run dist:installers -- win-x64` | Per-user NSIS Setup and ZIP |
| `npm run dist:installers -- mac-arm64` | Apple Silicon DMG |
| `npm run dist:installers -- mac-x64` | Intel DMG |
| `npm run dist:installers -- linux-x64` | DEB, AppImage and tar.gz |

Use a graphical session for the Electron tests. Linux verification needs `xvfb-run`, `xauth` and `dpkg-deb`. The [installer script](scripts/installer.js) selects the current host, builds without publishing, checks the packaged source, metadata and local MCP exchange and writes verified artifacts with SHA-256 files to `dist/verified`. Use a fresh directory per build and check the version before collecting files. The [manual Actions workflow](.github/workflows/desktop-installers.yml) performs installation and removal on disposable Windows and Ubuntu runners. Each target checks a pinned [Google FLEURS](https://huggingface.co/datasets/google/fleurs) Russian sample from the [transcribe.cpp test set](https://github.com/handy-computer/transcribe.cpp/blob/fcdf11ce393741db1bf7a84c9d3b6d74c6684866/samples/README.md) with the packaged GigaAM helper. The installer workflow also downloads and tests the pinned Qwen weights once per build target.

Release 0.9.9 has no Windows publisher signature or Apple notarization. Its macOS application has a local ad hoc signature. These manual builds do not use signing credentials. The earlier signing scripts are for signed distributions and should not be used to claim a trusted signature for this release. The [download workflow](.github/workflows/verify-downloads.yml) compares each public package and checksum with the manifest committed to the release tag.

The manual **Build desktop installers** workflow also offers an **adapters** option. It checks the pinned Codex client and host on disposable Windows and macOS runners with a blank profile. Its Linux job uses a private Xvfb display and a temporary text field to verify held modifiers. The Windows job also sends a single click to the foreground button in its own WPF test process. Running `npm run test:windows-button` locally performs a read-only probe. The pointer mode is restricted to a manually requested GitHub-hosted desktop. On macOS `node scripts/start.js scripts/check-mac-overlay.js` checks the worker with an overlapping Electron window without requesting additional permissions. The test log reports whether Accessibility was available. With existing permission on a manually dispatched GitHub runner, a second fixture verifies rejection of a covered button, a single AXPress once visible, and rejection of a replay.

On Windows, macOS and Linux, `node scripts/start.js scripts/check-model-scroll.js` replays three oversized model responses against a hidden, 9,000-pixel document. It checks the resulting scroll position, the newly painted color and the image included in the next request to a simulated provider. This test never controls the system mouse. Use `xvfb-run -a` with the command on a headless X11 runner.

The Linux adapters job also runs [a GTK3 document](scripts/gtk-pages.py) on a fresh Xvfb display. Its [test](scripts/check-gtk-pages.js) checks the focused window and process ID before each command and reads the vertical adjustment after page keys and wheel events. This job uses the Ubuntu packages `python3-gi`, `gir1.2-gtk-3.0` and `xdotool`. The application package has no new dependency. GNOME portal message tests use a simulated session.

The separate **local-model** option starts Ollama on a disposable Ubuntu runner, verifies the runtime archive and model manifest, then runs `npm run test:local-action -- ollama qwen3-vl:2b-instruct` against two generated images. It downloads approximately 3.7 GB into temporary storage. This check simulates the click and never controls a desktop. It logs the current stage after 100 seconds. Each model request keeps its production deadline of 120 seconds. The command stops after 360 seconds even if the transport ignores cancellation. [Timing tests](test/local-action.test.js) exercise all three cases on a virtual clock. The adapter and local model checks require no paid account.

On Windows x64, run `npm run test:gigaam -- --catalog` with the local GigaAM worker and a Russian system voice. The test synthesizes a Russian phrase for each Windows action, uses the real recognizer and checks the matched command ID. It uses no microphone or desktop input. The separate `npm run test:gigaam` suite covers additional spellings and incomplete commands. Regenerate the [command reference](docs/command-reference.md) with `node scripts/command-reference.js` when editing the catalog.

To test delivery of changed images to a signed-in Codex CLI, run `node scripts/check-codex-view.js` with an optional model ID as the first argument. The check consumes subscription allowance. It sends a generated blue rectangle, simulates a single click, then sends a second PNG and a random receipt. Only the image contains the new color. The check requires the model to return both values and rejects extra actions. It uses no real screen, clipboard or desktop input.

On Windows, run `node scripts/start.js scripts/check-overlay-pixels.js --screen-grid` to measure the SVG tip on each connected monitor. The test only draws generated marks in hidden windows. Run `node scripts/start.js scripts/check-windows-wheel.js --renderer` to send wheel events to a test document inside Electron. Reserve `--hosted` for the isolated GitHub Windows job. It uses native input. The adapters workflow also moves the pointer while a simulated model reply is pending on Windows and macOS. Run `node scripts/start.js scripts/check-waiting-pointer.js --virtual` for a local simulation without mouse input.

Once a version is public, run **Launch released desktops** to download the packages named in the current manifest and check the visible windows. Its **local_model** checkbox additionally tests bundled GigaAM and the llama server from the Windows ZIP, both Mac disk images, AppImage and DEB. Each of these five jobs downloads the two pinned Qwen3-VL files into a fresh temporary directory (1.93 GB per job). The application verifies both digests. The test uses Electron’s image decoder and the same visual cues as the running application. Only a proposed click within the requested centre region can advance the two generated frames. No system input is sent. The checkbox defaults to off. To repeat the image test with existing weights, run `node scripts/start.js scripts/check-packaged-vision.js "<model directory>" "<packaged llama directory>"`.

## Updating the command reference

Add actions to the catalog with platform and foreground constraints. Update the parser and conflict tests. Run `node scripts/command-reference.js` to regenerate [the list](docs/command-reference.md). Keep personalized phrases out of source control. The local name of a command must never become executable code.

Contributions are accepted under the [MIT license](LICENSE).
