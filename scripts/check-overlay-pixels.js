// Check the actual isolated renderer, including the SVG transforms. Use
// generated positions only. No desktop capture, real input or provider.
const assert = require("node:assert/strict");
const { screenPoint } = require("../app/share");

async function checkOverlay(win, dimensions) {
  const view = win.webContents;
  const { width, height, dpr } = await view.executeJavaScript(
    "({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})",
  );
  const pixels = {
    x: 0,
    y: 0,
    width: dimensions?.width ?? Math.round(width * dpr),
    height: dimensions?.height ?? Math.round(height * dpr),
  };
  let max = 0,
    count = 0,
    presses = 0;
  for (const [x, y] of [
    [790, 10],
    [0, 0],
    [1000, 1000],
    [998, 1],
    [522, 483],
  ]) {
    const anchor = screenPoint(pixels, { x, y });
    view.send("clear");
    view.send("mark", { action: "label", x, y, anchor, text: "Test" });
    view.send("mark", { action: "pointer", x, y, anchor });
    view.send("mark", { action: "tap" });
    const tips = await view.executeJavaScript(String.raw`(async()=>{
      for(let retry=0;retry<60 && !document.querySelector(".tap");retry++)
        await new Promise(resolve=>setTimeout(resolve,10));
      const pointer = document.querySelector(".pointer");
      const label = document.querySelector(".label");
      // The top of the quadratic from (65,29) via (69,24) to (72,30).
      const t=5/11;
      const apex=new DOMPoint(65+8*t-t*t,29-10*t+11*t*t);
      const tip=el=>{
        const pt=apex.matrixTransform(el.querySelector("path").getScreenCTM());
        return {x:pt.x*devicePixelRatio,y:pt.y*devicePixelRatio};
      };
      for(const effect of [...pointer.getAnimations(),...label.getAnimations()])
        effect.finish();
      const svg = pointer.querySelector('svg');
      const animation=svg.getAnimations()[0];
      const readings=[tip(label)];
      if(animation){
        animation.pause();
        animation.currentTime=animation.effect.getTiming().duration/2;
        readings.push(tip(pointer));
        animation.finish();
      }
      readings.push(tip(pointer));
      return readings;
    })()`);
    assert.ok(tips.length >= 2);
    if (tips.length === 3) presses++;
    count += tips.length;
    for (const p of tips)
      max = Math.max(max, Math.hypot(p.x - anchor.x, p.y - anchor.y));
  }
  view.send("clear");
  console.log("Overlay", pixels.width, pixels.height, dpr, {
    count,
    presses,
    max,
  });
  assert.ok(max < 0.125, "SVG tips should land on the same physical pixel");
}
module.exports = { checkOverlay };

if (process.argv.includes("--screen-grid")) {
  const { app, BrowserWindow, screen } = require("electron");
  const { join } = require("node:path");
  const { mkdtempSync } = require("node:fs");
  const { tmpdir } = require("node:os");
  const { setTimeout: wait } = require("node:timers/promises");
  const { placeWindow } = require("../app/bar-bounds");
  const deadline = setTimeout(() => {
    console.error("Overlay test timed out");
    app.exit(1);
  }, 20000);
  app.setPath("userData", mkdtempSync(join(tmpdir(), "osn-pixels-")));
  app
    .whenReady()
    .then(async () => {
      const win = new BrowserWindow({
        show: false,
        frame: false,
        transparent: true,
        focusable: false,
        skipTaskbar: true,
        resizable: false,
        hasShadow: false,
        webPreferences: {
          preload: join(__dirname, "../app/preload.js"),
          sandbox: true,
          contextIsolation: true,
          backgroundThrottling: false,
        },
      });
      win.setIgnoreMouseEvents(true);
      await win.loadFile(join(__dirname, "../app/overlay.html"));
      for (const display of screen.getAllDisplays()) {
        placeWindow(win, display.bounds);
        await wait(250);
        const pixels =
          process.platform === "win32"
            ? require("../app/windows-state")
                .native()
                .bounds(screen.dipToScreenRect(null, display.bounds))
            : undefined;
        const dpr = await win.webContents.executeJavaScript("devicePixelRatio");
        assert.ok(Math.abs(dpr - display.scaleFactor) < 0.001);
        await checkOverlay(win, pixels);
      }
      clearTimeout(deadline);
      win.destroy();
      app.quit();
    })
    .catch((e) => {
      console.error(e);
      app.exit(1);
    });
}
