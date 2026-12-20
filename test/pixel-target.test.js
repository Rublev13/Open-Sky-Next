const test = require("node:test");
const assert = require("node:assert/strict");
const { screenPoint, displayTarget } = require("../app/share");
const { windowsClick } = require("../app/input-guard");

const logical = { x: 0, y: 0, width: 1707, height: 960 };
const primary = { x: 0, y: 0, width: 2560, height: 1440 };
const secondary = { x: -1920, y: 537, width: 1920, height: 1080 };

function decode(point, [x, y, w, h]) {
  const events = windowsClick(point, [x, y, w, h], 2, 1);
  return {
    x: x + Math.floor((events.readInt32LE(8) * w) / 65536),
    y: y + Math.floor((events.readInt32LE(12) * h) / 65536),
  };
}

test("150% physical input and overlay use the same pixel without a DIP round trip", () => {
  let oldMisses = 0;
  for (let x = 0; x <= 1000; x += 10)
    for (let y = 0; y <= 1000; y += 10) {
      const expected = {
        x: Math.min(2559, Math.round(2.56 * x)),
        y: Math.min(1439, Math.round(1.44 * y)),
      };
      const dip = screenPoint(logical, { x, y });
      if (
        Math.round(dip.x * 1.5) !== expected.x ||
        Math.round(dip.y * 1.5) !== expected.y
      )
        oldMisses++;
      const { at, input, anchor } = displayTarget(logical, { x, y }, primary);
      assert.deepEqual(at, dip);
      assert.deepEqual(input, expected);
      assert.deepEqual(anchor, expected);
      assert.deepEqual(decode(input, [-1920, 0, 4480, 1617]), expected);
    }
  assert.equal(oldMisses, 8192);
});

test("4K and an offset display have local labels and absolute input", () => {
  const main = { ...primary, width: 3840, height: 2160 };
  const secondaryDips = { x: -1536, y: 430, width: 1536, height: 865 };
  for (const [bounds, pixels] of [
    [logical, main],
    [secondaryDips, secondary],
  ]) {
    for (const value of [0, 0.2, 0.5, 2.4, 499.99, 750, 999, 999.99, 1000]) {
      const point = { x: value, y: value };
      const { anchor, input } = displayTarget(bounds, point, pixels);
      assert.deepEqual(input, {
        x: pixels.x + anchor.x,
        y: pixels.y + anchor.y,
      });
      assert.ok(anchor.x >= 0 && anchor.x < pixels.width);
      assert.ok(anchor.y >= 0 && anchor.y < pixels.height);
      assert.deepEqual(decode(input, [-1920, 0, 5760, 2160]), input);
    }
  }
});

test("a missing verified rectangle cannot authorize a Windows input", () => {
  const point = { x: 790, y: 10, anchor: { x: 1, y: 2 } };
  assert.throws(() => displayTarget(logical, point, null));
  const windows = displayTarget(logical, point, primary);
  assert.deepEqual(windows.input, { x: 2022, y: 14 });
  assert.deepEqual(windows.anchor, windows.input);
  const mac = displayTarget(logical, point);
  assert.deepEqual(mac.input, screenPoint(logical, point));
  assert.equal(mac.anchor, undefined);
});
