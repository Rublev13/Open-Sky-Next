// A custom model can ask for more pixels than the desktop tool permits.
// Exercise that boundary through the real gateway and an offscreen Chromium
// document. Only the replies are synthetic. No network, microphone, system
// input, shared desktop, or credentials are used by the probe.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { CustomGateway } = require("../app/vercel");

app.setPath("userData", mkdtempSync(join(tmpdir(), "osn-wheel-")));
app.dock?.hide();
app.commandLine.appendSwitch("force-device-scale-factor", "1");

async function run(web) {
  let latest;
  web.setFrameRate(60);
  web.on("paint", (_, rect, image) => {
    latest = image;
  });
  const page =
    "<!doctype html><style>body{margin:0}div{height:3000px}</style>" +
    '<div style="background:red"></div><div style="background:lime"></div><div style="background:blue"></div>';
  await web.loadURL("data:text/html," + encodeURIComponent(page));
  await web.executeJavaScript("scrollTo(0,3600)");
  // Bitmap order is BGRA on the supported desktop architectures.
  const painted = async (position, channel) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      await wait(25);
      if ((await web.executeJavaScript("scrollY")) !== position) continue;
      const image = latest;
      if (!image || image.isEmpty()) continue;
      const p = image.toBitmap();
      if (
        p[channel] > 230 &&
        p[(channel + 1) % 3] < 30 &&
        p[(channel + 2) % 3] < 30
      )
        return "data:image/jpeg;base64," + image.toJPEG(90).toString("base64");
    }
    throw Error("No matching frame at y=" + position);
  };

  let last = await painted(3600, 1);
  for (const [amount, dy, end, channel] of [
    [5000, 3000, 6600, 0],
    ["-5010.5", -3000, 3600, 1],
    [-4200.25, -3000, 600, 2],
  ]) {
    let calls = 0,
      inputs = 0,
      frames = 0,
      answer;
    const client = new CustomGateway(
      "",
      {
        model: "test",
        baseUrl: "https://example.invalid/v1",
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => {
          frames++;
          return last;
        },
        act: async (steps) => {
          assert.deepEqual(steps, [{ action: "scroll", dy }]);
          assert.equal(++inputs, 1);
          assert.equal(frames, 1);
          web.sendInputEvent({
            type: "mouseWheel",
            x: 120,
            y: 120,
            deltaX: 0,
            deltaY: -dy,
            canScroll: true,
            hasPreciseScrollingDeltas: true,
          });
          const next = await painted(end, channel);
          assert.notEqual(next, last);
          last = next;
          return "Executed";
        },
        done(text) {
          answer = text;
        },
        error(text) {
          throw Error(text);
        },
      },
      async (_, options) => {
        const { messages } = JSON.parse(options.body);
        assert.ok(JSON.stringify(messages).includes(last));
        assert.ok(++calls <= 2);
        const message =
          calls === 1
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    type: "function",
                    id: "wheel",
                    function: {
                      name: "desktop",
                      arguments: JSON.stringify({
                        steps: [{ action: "scroll", dy: amount }],
                      }),
                    },
                  },
                ],
              }
            : { role: "assistant", content: "Next section" };
        return Response.json({ choices: [{ message }] });
      },
    );
    try {
      await client.ask("Find the next section");
      assert.equal(answer, "Next section");
      assert.deepEqual([calls, frames, inputs], [2, 2, 1]);
      console.log(
        "Requested",
        JSON.stringify(amount),
        "sent",
        dy,
        "new frame at",
        end,
      );
    } finally {
      client.close();
    }
  }
}
app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      width: 420,
      height: 300,
      show: false,
      useContentSize: true,
      webPreferences: {
        offscreen: true,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    try {
      await run(window.webContents);
    } finally {
      window.destroy();
    }
  })
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
