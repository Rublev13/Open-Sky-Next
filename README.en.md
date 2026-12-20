<h1 align="center"><img src="docs/cover.svg" alt="Open Sky Next" width="100%"></h1>

<p align="center">
  <strong>Control your desktop by voice or text</strong><br>
  <a href="https://github.com/Rublev13/Open-Sky-Next/releases/tag/v0.9.9">Download 0.9.9</a> ·
  <a href="docs/command-reference.md">Command reference</a> ·
  <a href="docs/local.md">Local models</a> ·
  <a href="README.md">Русский</a>
</p>

**Open Sky Next** handles common desktop requests directly. Try **Open Calculator**, **Open Google Chrome** or **Open Downloads**. Connect a vision model for tasks that need an image or a question answered. Start with a blank window, select a screen and keep the stop control within reach.

**New in 0.9.9** · Every installer includes GigaAM and Whisper. Linux users can now run the built-in Qwen3-VL model without installing a server. On Windows, the arrow and click now share one physical pixel, and “Scroll down” reaches the active document even if the pointer was left over the bar. On Intel Macs, Qwen and Whisper use Accelerate. Mac display notifications leave the request running when the layout is unchanged. The command-line tool opens Movies on macOS. [Test results](docs/verification.md) · [132 upstream reports](docs/next-issues.md)

## Get the app

| System | Install | Portable |
| --- | --- | --- |
| **Windows x64** | [Setup EXE · 414 MiB](https://github.com/Rublev13/Open-Sky-Next/releases/download/v0.9.9/Open-Sky-Next-0.9.9-win-x64-Setup.exe) | [ZIP · 448 MiB](https://github.com/Rublev13/Open-Sky-Next/releases/download/v0.9.9/Open-Sky-Next-0.9.9-win-x64.zip) |
| **macOS · Apple Silicon** | [DMG · arm64 · 420 MiB](https://github.com/Rublev13/Open-Sky-Next/releases/download/v0.9.9/Open-Sky-Next-0.9.9-mac-arm64.dmg) | — |
| **macOS · Intel** | [DMG · x64 · 424 MiB](https://github.com/Rublev13/Open-Sky-Next/releases/download/v0.9.9/Open-Sky-Next-0.9.9-mac-x64.dmg) | — |
| **Linux x64** | [DEB · Ubuntu / Debian · 398 MiB](https://github.com/Rublev13/Open-Sky-Next/releases/download/v0.9.9/Open-Sky-Next-0.9.9-linux-amd64.deb) | [AppImage · 414 MiB](https://github.com/Rublev13/Open-Sky-Next/releases/download/v0.9.9/Open-Sky-Next-0.9.9-linux-x64.AppImage) · [tar.gz · 416 MiB](https://github.com/Rublev13/Open-Sky-Next/releases/download/v0.9.9/Open-Sky-Next-0.9.9-linux-x64.tar.gz) |

Download the matching `.sha256` file from the [release](https://github.com/Rublev13/Open-Sky-Next/releases/tag/v0.9.9) or check your download against the [tagged SHA-256 list](docs/checksums/v0.9.9.txt). Run `Get-FileHash -Algorithm SHA256 .\Open-Sky-Next-0.9.9-win-x64-Setup.exe` on Windows, `shasum -a 256` on macOS or `sha256sum` on Linux with the path to your package. Compare the entire hash. If it differs, do not open the file.

> [!IMPORTANT]
> This release has no Windows publisher certificate. The Mac app is ad hoc signed, without Apple notarization or Developer ID. The Linux files are outside distribution repositories. Keep OS protections enabled. If your device requires a trusted signature, wait for a signed release. SHA-256 checks file integrity. See [security and privacy](SECURITY.md).

- **Windows x64** · Run Setup or extract the entire ZIP into a new directory and open `Open Sky Next.exe`. User data is stored in `%APPDATA%\Open Sky Next`.
- **Mac** · Choose the DMG for your processor and move Open Sky Next to Applications. Grant microphone, screen recording and Accessibility permissions for the features you need.
- **Linux x64** · From your download directory run `sudo apt install ./Open-Sky-Next-0.9.9-linux-amd64.deb` on Ubuntu or Debian. Launch `open-sky-next` as an ordinary user. See [Linux and Wayland](docs/linux.md) for AppImage, tar.gz, desktop tools and limitations.

Updates are manual. Quit the old version via the tray or menu before replacing the package. Update any external client configuration if the installation path changes.

## Make a command your own

1. Open **Settings → Commands**. Find **Close Google Chrome** on Windows.
2. Select the action and add **Finish browsing** on a new line. Save it, return to the bar and try it with an empty Chrome window.
3. Use **My phrases** to edit your shortcuts. Save an empty list to remove them. Each action can have up to five additional local phrases. Standard commands keep working.

There are **223 actions on Windows, 88 on macOS and 67 on Linux**, including separate operations for each supported app. The [English and Russian reference](docs/command-reference.md) lists the available platforms and required foreground app for each action. Editing phrases suspends the microphone. An automatic local session can resume when you return.

**Close Google Chrome** requests a normal close of one window, including all tabs in that window. It uses the active Chrome window on the shared display, or the only matching window there. With several candidates and no selection, activate the intended window first. Save and exit dialogs remain under your control. **Close tab** is a separate command.

With local speech recognition on Windows, say **Close Google Chrome** or **Close the current window**. A short transcript such as “Close window” may have lost the application name. The bar asks for a target and keeps listening. Typed shortcuts still work. In Russian, 32 command cards include additional spoken examples that you can search by sound.

## Choose a model

| Connection | Setup |
| --- | --- |
| Built-in Qwen3-VL-2B | Choose the on-device option on Windows, macOS or Linux x64. Allow about 1.9 GB for the initial model download. |
| LM Studio | Load a vision model and start a local server. Point the custom connection at `http://127.0.0.1:1234/v1` for a default setup. |
| Ollama | Load a vision model such as `qwen3-vl:2b-instruct` and connect to `http://127.0.0.1:11434/v1`. |
| ChatGPT | Select ChatGPT and sign in with Codex when prompted. Tests use the subscription available in that client. |
| Claude Code, Gemini CLI and Antigravity CLI | Use the official client with [the local MCP bridge](docs/clients.md). Authentication stays in the client. Bridge tests did not use paid Claude or Gemini accounts. |
| API providers | Choose **API key** for a direct provider connection. Check the provider's API access and billing separately. |

In **Settings → Your AI → Switch**, keep a known working connection until the new one passes its checks. Small models can misread UI controls. Use the most restrictive review mode when trying a new provider. Cloud connections can receive your request, permitted screen content and, for live voice, audio.

## Voice and displays

- In **Settings → Voice**, use the microphone test to preview the recognized words without executing them. All seven downloads include GigaAM v4 E2E-RNN-T Q8_0 and Whisper. Russian selects GigaAM by default for local recognition. An explicit [Whisper server port](docs/local.md#add-voice-with-whisper) takes precedence over both bundled engines.
- **Stop**, **Esc** or hiding the bar ends a session. Local listening can accept another request after an action is cancelled. Uncertain actions are never automatically repeated.
- On Windows, local voice commands that name a program, such as **Close Google Chrome**, can finish when Windows returns focus to the bar on its own. Clicking the bar, typing or reopening it interrupts this operation. When a screen changes after an action, ChatGPT receives the updated image in the current Codex turn. [How we tested the second image](docs/verification.md).
- Choose one screen under **Settings → More** on Windows or Mac. Try **Switch to the left monitor** or **Switch to the 4K monitor**. Windows checks native display edges to handle fractional scaling. A real Windows setup with a 4K panel at 150% and a Full HD panel at 100% was tested. Version 0.9.9 corrects the bar height when you move it from 4K to Full HD. Opening Settings during a move keeps the new position. The 225% and 125% pair is simulated. Linux support varies by desktop environment.

## Development and credits

Use Node.js 24 and npm. See [Contributing](CONTRIBUTING.md) for setup, tests and packaging. The [installer workflow](https://github.com/Rublev13/Open-Sky-Next/actions/runs/50610861958) runs on native hosts. [Report an issue](https://github.com/Rublev13/Open-Sky-Next/issues/new/choose) using sample data only.

[Ilya Rublev · @Rublev13](https://github.com/Rublev13) maintains this fork with [Codex · @codex](https://github.com/codex) as an AI development assistant from OpenAI. Built on [OpenSky 0.9.4](https://github.com/saadkamal/opensky/tree/84115c51439e8a81d809c53bdbe83d024b00e413) by Saad Kamal and the original contributors. [Contributors](CONTRIBUTORS.md) · [MIT license](LICENSE) · [Changelog in Russian](CHANGELOG.md)
