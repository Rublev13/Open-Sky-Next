// An OS resize can dispatch WM_SIZE and enter Electron before the native
// call has returned. Keep the synchronous path observable without using
// a real desktop, including on the Linux and Mac builders.
const test = require("node:test");
const assert = require("node:assert/strict");
const { placeBar } = require("../app/bar-bounds");
const { EventEmitter } = require("node:events");

Object.defineProperty(process, "platform", { value: "win32" });
const calls = [];
let synchronous = 0;
const resize = Object.assign(() => synchronous++, {
  async(...args) {
    calls.push(args);
  },
});
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: {
    load: () => ({
      func: (sig) => (sig.includes("SetWindowPos") ? resize : () => 1),
    }),
  },
};
const native = require("../app/native");

test("the Win32 size correction never calls SetWindowPos on Electron's UI stack", () => {
  const handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(123n);
  let settled = 0;
  native.resizeBar(handle, 340, 63, () => settled++);
  assert.equal(synchronous, 0);
  assert.equal(settled, 0);
  assert.equal(calls.length, 1);
  const args = calls.shift();
  const finish = args.pop();
  assert.deepEqual(args, [123n, null, 0, 0, 340, 63, 0x416]);
  finish(null, 1);
  assert.equal(settled, 1);
});

function bar() {
  let bounds;
  const calls = [];
  const handle = Buffer.alloc(8);
  const screen = {
    getDisplayMatching: ({ x }) => ({ scaleFactor: x < 0 ? 1 : 1.5 }),
  };
  const win = Object.assign(new EventEmitter(), {
    closed: false,
    setBounds(next) {
      assert.equal(this.closed, false);
      const minHeight = next.x < 0 ? 56 : 38;
      bounds = { ...next, height: Math.max(next.height, minHeight) };
    },
    getBounds: () => ({ ...bounds }),
    getNativeWindowHandle: () => handle,
    isDestroyed: () => win.closed,
  });
  const driver = {
    resizeBar(id, width, height, finish) {
      assert.equal(id, handle);
      const { x, y } = bounds;
      calls.push({
        width,
        height,
        settle(staleOrigin = false) {
          if (staleOrigin) Object.assign(bounds, { x, y });
          const { scaleFactor } = screen.getDisplayMatching(bounds);
          bounds.width = Math.round(width / scaleFactor);
          bounds.height = Math.round(height / scaleFactor);
          finish(null, 1);
        },
        fail: () => finish(Error("Unavailable")),
      });
    },
  };
  const show = (width, height = 42, x = -800) =>
    placeBar(win, { x, y: 8, width, height }, screen, driver);
  return { win, driver, show, calls };
}

test("a late compact resize cannot shrink Settings or undo the move back to 4K", () => {
  const { win, show, calls } = bar();
  show(240);
  show(260);
  show(425, 480, 200);
  assert.equal(calls.length, 1);
  assert.equal(win.getBounds().x, 200);
  calls.shift().settle();
  assert.deepEqual(win.getBounds(), { x: 200, y: 8, width: 425, height: 480 });
  assert.equal(calls.length, 0);
});

test("compact requests coalesce and keep a newer drag position", () => {
  const { win, show, calls } = bar();
  show(240);
  show(220);
  show(321);
  assert.equal(calls.length, 1);
  win.emit("will-move", {}, { x: -602, y: 20 });
  win.setBounds({ x: -602, y: 20, width: 321, height: 42 });
  const first = calls.shift();
  assert.equal(first.height, 42);
  first.settle(true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].width, 321);
  calls.shift().settle();
  assert.deepEqual(win.getBounds(), { x: -602, y: 20, width: 321, height: 42 });
  assert.equal(calls.length, 0);
});

test("a stale origin is corrected when a compact bar switches scale mid-resize", () => {
  const { win, show, calls } = bar();
  show(241);
  show(227, 42, -820);
  show(420, 280, 280);
  calls.shift().settle(true);
  assert.deepEqual(win.getBounds(), { x: 280, y: 8, width: 420, height: 280 });
  assert.equal(win.listenerCount("will-move"), 0);
  assert.equal(calls.length, 0);
});

test("a closed bar is never touched by the late native completion", () => {
  const { win, show, calls } = bar();
  show(240);
  show(430, 250);
  win.closed = true;
  calls.shift().settle();
  assert.equal(calls.length, 0);
  assert.equal(win.listenerCount("will-move"), 0);
});

test("a declined correction or unavailable worker leaves the next resize usable", () => {
  const { win, driver, show, calls } = bar();
  show(240);
  calls.shift().fail();
  assert.equal(calls.length, 0);
  const resizeBar = driver.resizeBar;
  driver.resizeBar = () => {
    throw Error("No worker");
  };
  assert.doesNotThrow(() => show(280));
  assert.equal(win.listenerCount("will-move"), 0);
  driver.resizeBar = resizeBar;
  show(300);
  calls.shift().settle();
  assert.equal(win.getBounds().height, 42);
  assert.equal(calls.length, 0);
});
