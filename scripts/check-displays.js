// Default: geometry and capture IDs only. --capture-size opens each stream
// locally and discards it immediately. Never read pixels, save or send input.
const { app, screen, BrowserWindow, desktopCapturer } = require("electron");
const { mkdtempSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const assert = require("node:assert/strict");
const { BarBounds, placeBar, placeWindow } = require("../app/bar-bounds");
const { WorkScreen } = require("../app/share");
// Optional, hidden Windows test. Exercise real size corrections on mixed
// DPI displays, including several newer requests before the first settles.
async function resizeBars(win, displays, driver) {
  const wait = require("node:timers/promises").setTimeout;
  let submitting = false;
  let nested = 0,
    pending = 0,
    peak = 0,
    corrections = 0,
    checked = 0;
  const onResize = () => {
    if (submitting) nested++;
  };
  win.on("resize", onResize);
  const observed = {
    resizeBar(handle, width, height, finish) {
      submitting = true;
      corrections++;
      peak = Math.max(peak, ++pending);
      try {
        driver.resizeBar(handle, width, height, (error, result) => {
          pending--;
          finish(error, result);
        });
      } finally {
        submitting = false;
      }
    },
  };
  const show = (display, width, height) => {
    const bounds = new BarBounds().place(
      display.workArea,
      null,
      { width, height },
      display,
    );
    placeBar(win, bounds, screen, observed);
    return bounds;
  };
  async function check(display, bounds) {
    for (let i = 0; pending && i < 200; i++) await wait(10);
    assert.equal(pending, 0, "A resize worker failed to finish");
    const actual = win.getBounds();
    assert.equal(screen.getDisplayMatching(actual).id, display.id);
    for (const key of ["x", "y", "width", "height"])
      assert.ok(
        Math.abs(actual[key] - bounds[key]) <= 2,
        JSON.stringify({ actual, bounds }),
      );
    checked++;
  }
  const main = screen.getPrimaryDisplay();
  for (const display of displays) {
    for (let i = 0; i < 10; i++) {
      await check(main, show(main, 240, 42));
      await check(display, show(display, 220, 42));
      await check(display, show(display, 321, 42));
      await check(display, show(display, 420, 212));
      await check(display, show(display, 231, 42));
      show(display, 241, 42);
      show(display, 227, 42);
      await check(display, show(display, 337, 42));
      show(display, 225, 42);
      await check(main, show(main, 420, 280));
    }
  }
  win.off("resize", onResize);
  console.log("Hidden bar resize checks", {
    checked,
    corrections,
    peak,
    nested,
  });
  assert.equal(nested, 0, "Entered Electron from the foreign stack");
  assert.ok(peak <= 1, "Overlapping size corrections");
}

app.setPath("userData", mkdtempSync(join(tmpdir(), "sky-display-")));
app
  .whenReady()
  .then(async () => {
    const native =
      process.platform === "win32" && require("../app/windows-state").native();
    const screens = new WorkScreen(
      screen,
      native
        ? (bounds) => native.bounds(screen.dipToScreenRect(null, bounds))
        : undefined,
    );
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
    console.log(sources.map(({ id, display_id }) => ({ id, display_id })));
    const win = new BrowserWindow({
      width: 240,
      height: 42,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      hasShadow: false,
      skipTaskbar: true,
    });
    const driver = process.platform === "win32" ? require("../app/native") : {};
    if (process.argv.includes("--capture-size"))
      await win.loadFile(join(__dirname, "display-probe.html"));
    const overlay = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      focusable: false,
      hasShadow: false,
      skipTaskbar: true,
    });
    for (const display of screens.all()) {
      const { id, bounds, workArea, scaleFactor, rotation, nativeOrigin } =
        display;
      console.log({
        id,
        bounds,
        workArea,
        scaleFactor,
        rotation,
        nativeOrigin,
      });
      if (screens.all().length > 1) screens.choose(id);
      const number =
        process.platform === "win32"
          ? require("../app/native").primaryScreen
          : undefined;
      assert.ok(
        screens.source(sources, number),
        "Cannot identify selected display",
      );
      if (process.argv.includes("--capture-size")) {
        const session = win.webContents.session;
        session.setDisplayMediaRequestHandler((req, done) => {
          if (
            req.frame !== win.webContents.mainFrame ||
            req.audioRequested ||
            screens.display().id !== id
          )
            return done(null);
          done({ video: screens.source(sources, number) });
        });
        const size = await win.webContents.executeJavaScript(
          "(async()=>{const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:24},audio:false});try{const video=document.createElement('video');video.muted=true;video.srcObject=stream;await video.play();return [video.videoWidth,video.videoHeight];}finally{for(const t of stream.getTracks())t.stop()}})()",
        );
        console.log("stream size", size);
        assert.ok(
          Math.abs(size[0] - bounds.width * scaleFactor) <= 2 &&
            Math.abs(size[1] - bounds.height * scaleFactor) <= 2,
        );
      }
      const layout = new BarBounds();
      const initial = layout.place(workArea, null, undefined, display);
      placeWindow(overlay, bounds);
      placeBar(win, initial, screen, driver);
      await new Promise((resolve) => setTimeout(resolve, 150));
      console.log({ initial, reported: win.getBounds() });
      console.log("overlay", overlay.getBounds());
      for (const key of ["x", "y", "width", "height"])
        assert.ok(Math.abs(overlay.getBounds()[key] - bounds[key]) <= 2);
      assert.equal(screen.getDisplayMatching(win.getBounds()).id, id);
      assert.ok(
        Math.abs(win.getBounds().width - initial.width) <= 2 &&
          Math.abs(win.getBounds().height - initial.height) <= 2,
      );
      assert.deepEqual(layout.fit(screen, win.getBounds()), initial);
      if (native) {
        const rect = screen.dipToScreenRect(null, bounds);
        const pixels = native.bounds(rect);
        console.log("native display", pixels);
        assert.ok(pixels);
        const option = screens.options(true).find((screen) => screen.id === id);
        assert.equal(option.width, pixels.width);
        assert.equal(option.height, pixels.height);
        assert.equal(native.display(pixels), native.display(rect));
        for (const delta of [-1, 1]) {
          assert.deepEqual(
            native.bounds({ ...pixels, width: pixels.width + delta }),
            pixels,
          );
        }
        assert.equal(native.bounds({ ...pixels, x: pixels.x + 10 }), null);
        for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
          const point = {
            x: bounds.x + Math.round(ratio * (bounds.width - 1)),
            y: bounds.y + Math.round(ratio * (bounds.height - 1)),
          };
          const physical = screen.dipToScreenPoint(point);
          const back = screen.screenToDipPoint(physical);
          console.log({ point, physical, back });
          assert.ok(
            Math.abs(point.x - back.x) <= 1 && Math.abs(point.y - back.y) <= 1,
          );
        }
      }
    }
    if (native && process.argv.includes("--resize"))
      await resizeBars(win, screens.all(), driver);
    win.destroy();
    overlay.destroy();
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
