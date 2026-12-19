# Open Sky Next reliability tracker

This snapshot covers 114 open [upstream issues](https://github.com/saadkamal/opensky/issues) collected for the 0.9.5 preview based on [OpenSky 0.9.4](https://github.com/saadkamal/opensky/commit/84115c51439e8a81d809c53bdbe83d024b00e413). Each issue appears once. Some are requests or announcements. The grouping is for triage and does not change upstream status.

## Monitor selection and mixed DPI

The preview lists physical resolution and scale, corrects the bar and overlay after DPI changes, releases stale capture, and keeps confirmations on the selected screen. Native 4K and Full HD capture tested. WGC denial, Moonlight and 115% remain unverified.

[#371](https://github.com/saadkamal/opensky/issues/371), [#492](https://github.com/saadkamal/opensky/issues/492), [#482](https://github.com/saadkamal/opensky/issues/482), [#467](https://github.com/saadkamal/opensky/issues/467), [#291](https://github.com/saadkamal/opensky/issues/291), [#248](https://github.com/saadkamal/opensky/issues/248)

## First pointer position

Reproduced the animation overriding the first transform. Added a renderer check for the first frame and a separate opacity animation.

[#390](https://github.com/saadkamal/opensky/issues/390)

## Keyboard access during practice

Made the Windows practice panel reachable with Alt+Tab and its instructions tabbable. Renderer test covers the focus target and Skip. A real NVDA session is pending.

[#472](https://github.com/saadkamal/opensky/issues/472)

## Local model installation

Added Pause, Resume after restart, and a remaining-space check. Kept the existing verification and retry path. A partial file still has to pass its checksum.

[#423](https://github.com/saadkamal/opensky/issues/423), [#304](https://github.com/saadkamal/opensky/issues/304), [#338](https://github.com/saadkamal/opensky/issues/338)

## Provider setup

Recheck saved and environment keys when switching. Allow model entry after an unreachable endpoint. Deduplicate IDs before image probes. Request encrypted reasoning for stateless OpenAI conversations. Some servers require a separate native adapter.

[#498](https://github.com/saadkamal/opensky/issues/498), [#422](https://github.com/saadkamal/opensky/issues/422), [#401](https://github.com/saadkamal/opensky/issues/401), [#339](https://github.com/saadkamal/opensky/issues/339), [#366](https://github.com/saadkamal/opensky/issues/366)

## Windows applications and input

Fixed locations for Chrome and Firefox, arrow scan codes, F1 through F24 on Windows and more exact Polish and Russian commands. Arbitrary apps, addresses and arbitrary Polish speech remain model dependent.

[#28](https://github.com/saadkamal/opensky/issues/28), [#480](https://github.com/saadkamal/opensky/issues/480), [#421](https://github.com/saadkamal/opensky/issues/421), [#476](https://github.com/saadkamal/opensky/issues/476), [#496](https://github.com/saadkamal/opensky/issues/496), [#103](https://github.com/saadkamal/opensky/issues/103), [#162](https://github.com/saadkamal/opensky/issues/162)

## False pauses and takeover

Added visible bounds for maximized apps on Windows so hidden resize borders do not imply another display. Base code has safeguards for IME keys, foreground handoff and focus. No claim that every pause is fixed. Keep testing with different IMEs and accessibility providers.

[#491](https://github.com/saadkamal/opensky/issues/491), [#473](https://github.com/saadkamal/opensky/issues/473), [#462](https://github.com/saadkamal/opensky/issues/462), [#443](https://github.com/saadkamal/opensky/issues/443), [#442](https://github.com/saadkamal/opensky/issues/442), [#393](https://github.com/saadkamal/opensky/issues/393), [#374](https://github.com/saadkamal/opensky/issues/374), [#341](https://github.com/saadkamal/opensky/issues/341), [#312](https://github.com/saadkamal/opensky/issues/312), [#249](https://github.com/saadkamal/opensky/issues/249), [#220](https://github.com/saadkamal/opensky/issues/220), [#212](https://github.com/saadkamal/opensky/issues/212), [#195](https://github.com/saadkamal/opensky/issues/195), [#79](https://github.com/saadkamal/opensky/issues/79)

## Cloud subscriptions and external agents

Added a local MCP server for interactive clients and an Anthropic API provider. ChatGPT uses Codex. OpenCode and Android integrations are outside this preview.

[#169](https://github.com/saadkamal/opensky/issues/169), [#182](https://github.com/saadkamal/opensky/issues/182), [#306](https://github.com/saadkamal/opensky/issues/306), [#387](https://github.com/saadkamal/opensky/issues/387), [#494](https://github.com/saadkamal/opensky/issues/494)

## Guard and lifecycle regression coverage

The fork inherits fixes or checks in these areas from the base. Recheck each report on its original platform before declaring it resolved.

[#134](https://github.com/saadkamal/opensky/issues/134), [#286](https://github.com/saadkamal/opensky/issues/286), [#288](https://github.com/saadkamal/opensky/issues/288), [#321](https://github.com/saadkamal/opensky/issues/321), [#335](https://github.com/saadkamal/opensky/issues/335), [#336](https://github.com/saadkamal/opensky/issues/336), [#337](https://github.com/saadkamal/opensky/issues/337), [#348](https://github.com/saadkamal/opensky/issues/348), [#367](https://github.com/saadkamal/opensky/issues/367), [#368](https://github.com/saadkamal/opensky/issues/368), [#369](https://github.com/saadkamal/opensky/issues/369), [#370](https://github.com/saadkamal/opensky/issues/370), [#389](https://github.com/saadkamal/opensky/issues/389), [#411](https://github.com/saadkamal/opensky/issues/411), [#412](https://github.com/saadkamal/opensky/issues/412), [#413](https://github.com/saadkamal/opensky/issues/413), [#414](https://github.com/saadkamal/opensky/issues/414)

## ChatGPT desktop helper

Verified sign-in, model list and an image answer through an installed Codex. Base code checks for the CLI and its companion host. Proxy, Mac and missing-host cases still need live testing.

[#465](https://github.com/saadkamal/opensky/issues/465), [#453](https://github.com/saadkamal/opensky/issues/453), [#448](https://github.com/saadkamal/opensky/issues/448), [#439](https://github.com/saadkamal/opensky/issues/439), [#395](https://github.com/saadkamal/opensky/issues/395), [#353](https://github.com/saadkamal/opensky/issues/353), [#328](https://github.com/saadkamal/opensky/issues/328), [#323](https://github.com/saadkamal/opensky/issues/323), [#313](https://github.com/saadkamal/opensky/issues/313)

## Windows distribution and endpoint protection

Open. This preview is unsigned. Keep system protection enabled. Investigate using reproducible packages, a signing identity and vendor submissions.

[#470](https://github.com/saadkamal/opensky/issues/470), [#469](https://github.com/saadkamal/opensky/issues/469), [#458](https://github.com/saadkamal/opensky/issues/458), [#157](https://github.com/saadkamal/opensky/issues/157), [#110](https://github.com/saadkamal/opensky/issues/110)

## Voice and listening

Both Windows speech binaries tested with recorded sample audio. Physical microphones, individual languages, device switching and remote speech hosting still need testing.

[#493](https://github.com/saadkamal/opensky/issues/493), [#451](https://github.com/saadkamal/opensky/issues/451), [#354](https://github.com/saadkamal/opensky/issues/354), [#222](https://github.com/saadkamal/opensky/issues/222), [#168](https://github.com/saadkamal/opensky/issues/168), [#161](https://github.com/saadkamal/opensky/issues/161)

## Linux sessions and packages

Open platform validation. Includes X11, GNOME, Hyprland, KDE and AppImage distribution. The MCP preview excludes compositor-controlled sessions.

[#481](https://github.com/saadkamal/opensky/issues/481), [#415](https://github.com/saadkamal/opensky/issues/415), [#385](https://github.com/saadkamal/opensky/issues/385), [#363](https://github.com/saadkamal/opensky/issues/363), [#361](https://github.com/saadkamal/opensky/issues/361), [#352](https://github.com/saadkamal/opensky/issues/352), [#317](https://github.com/saadkamal/opensky/issues/317), [#223](https://github.com/saadkamal/opensky/issues/223), [#183](https://github.com/saadkamal/opensky/issues/183), [#153](https://github.com/saadkamal/opensky/issues/153)

## Other macOS reports

Retest native accessibility hit testing and application lifecycle on macOS hardware.

[#194](https://github.com/saadkamal/opensky/issues/194)

## General reliability, model quality and speed

More evidence needed. Reproduce with the reported providers, approximate input sizes, language and OS versions. A model passing vision tests does not establish computer-use capability.

[#475](https://github.com/saadkamal/opensky/issues/475), [#474](https://github.com/saadkamal/opensky/issues/474), [#466](https://github.com/saadkamal/opensky/issues/466), [#452](https://github.com/saadkamal/opensky/issues/452), [#449](https://github.com/saadkamal/opensky/issues/449), [#384](https://github.com/saadkamal/opensky/issues/384), [#360](https://github.com/saadkamal/opensky/issues/360), [#175](https://github.com/saadkamal/opensky/issues/175), [#154](https://github.com/saadkamal/opensky/issues/154), [#141](https://github.com/saadkamal/opensky/issues/141), [#90](https://github.com/saadkamal/opensky/issues/90)

## Feature proposals

Backlog. Includes UI translation, routing, workflow inspection, voice checks and research proposals.

[#378](https://github.com/saadkamal/opensky/issues/378), [#330](https://github.com/saadkamal/opensky/issues/330), [#263](https://github.com/saadkamal/opensky/issues/263), [#232](https://github.com/saadkamal/opensky/issues/232), [#229](https://github.com/saadkamal/opensky/issues/229), [#228](https://github.com/saadkamal/opensky/issues/228), [#227](https://github.com/saadkamal/opensky/issues/227), [#186](https://github.com/saadkamal/opensky/issues/186), [#149](https://github.com/saadkamal/opensky/issues/149), [#45](https://github.com/saadkamal/opensky/issues/45)

## Community and direction

Upstream announcements or community questions. No application bug identified.

[#297](https://github.com/saadkamal/opensky/issues/297), [#144](https://github.com/saadkamal/opensky/issues/144), [#39](https://github.com/saadkamal/opensky/issues/39)

## Discussion threads

Additional feedback reviewed for connection checks, false pauses, desktop control, microphone behaviour, and application launching appears in [#392](https://github.com/saadkamal/opensky/discussions/392), [#456](https://github.com/saadkamal/opensky/discussions/456), [#461](https://github.com/saadkamal/opensky/discussions/461), [#365](https://github.com/saadkamal/opensky/discussions/365), [#192](https://github.com/saadkamal/opensky/discussions/192). Other discussions in the snapshot include [#447](https://github.com/saadkamal/opensky/discussions/447), [#463](https://github.com/saadkamal/opensky/discussions/463), [#176](https://github.com/saadkamal/opensky/discussions/176), [#296](https://github.com/saadkamal/opensky/discussions/296), [#185](https://github.com/saadkamal/opensky/discussions/185), [#267](https://github.com/saadkamal/opensky/discussions/267), [#177](https://github.com/saadkamal/opensky/discussions/177), [#257](https://github.com/saadkamal/opensky/discussions/257), [#225](https://github.com/saadkamal/opensky/discussions/225), [#213](https://github.com/saadkamal/opensky/discussions/213), [#214](https://github.com/saadkamal/opensky/discussions/214), [#191](https://github.com/saadkamal/opensky/discussions/191), [#184](https://github.com/saadkamal/opensky/discussions/184).

## Test evidence

The Windows preview has automated coverage for these areas in [connection and display regressions](../test/next.test.js), [capture identity](../test/share.test.js), [keyboard focus](../test/windows-controls.test.js), [MCP request handling](../test/mcp.test.js), [keyboard events](../test/windows-extended-keys.test.js), [OpenAI turns](../test/openai.test.js) and [the Electron application](../scripts/smoke.js).

A Windows mixed-DPI test opened a 3840 × 2160 display at 150% and a 1920 × 1080 display at 100% to the left with a vertical offset. Both reported their native video sizes. Window bounds, overlay placement and coordinate conversion were checked without sending real clicks. Other arrangements, hot unplug and scale factors use synthetic fixtures. A live test with the reported application is still valuable even when a regression test passes.
