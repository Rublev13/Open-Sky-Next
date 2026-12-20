const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveFrame } = require("../app/live-frame");

function scene() {
  const cache = new LiveFrame();
  let pixel = 0xff111111,
    encodes = 0,
    reads = 0,
    fail = false;
  const canvas = {
    width: 7,
    height: 3,
    getContext: () => ({
      getImageData(x, y, w, h) {
        reads++;
        assert.deepEqual([x, y, w, h], [0, 0, canvas.width, canvas.height]);
        if (fail) throw Error("unavailable");
        const values = new Uint32Array(w * h).fill(0xff111111);
        // Only the very last pixel changes, including low bits.
        values[values.length - 1] = pixel;
        return { data: new Uint8ClampedArray(values.buffer) };
      },
    }),
    toDataURL(type, quality) {
      assert.equal(type, "image/jpeg");
      assert.equal(quality, 0.78);
      encodes++;
      return expected();
    },
  };
  const expected = () =>
    "data:image/jpeg;base64," +
    canvas.width +
    "x" +
    canvas.height +
    "-" +
    pixel;
  return {
    cache,
    canvas,
    sample(p = 0xff111111) {
      pixel = p;
      assert.equal(cache.encode(canvas), expected());
    },
    fail(value) {
      fail = value;
    },
    counts() {
      return [encodes, reads];
    },
  };
}

test("idle live frames reuse an exact full JPEG, including a one-frame notification and its disappearance", () => {
  const { sample, counts, cache } = scene();
  for (let i = 0; i < 60; i++) sample();
  assert.equal(counts()[0], 3);
  sample(0xff111110);
  sample();
  assert.equal(counts()[0], 4);
  cache.clear();
  assert.ok(!JSON.stringify(cache).includes("base64"));
  sample();
  assert.equal(counts()[0], 5);
});
test("moving pictures avoid readbacks and repeated misses leave the cache", () => {
  const { sample, counts } = scene();
  for (let i = 0; i < 20; i++) sample(i);
  assert.deepEqual(counts(), [20, 0]);
  for (let i = 0; i < 4; i++) sample();
  const before = counts();
  for (let i = 0; i < 100; i++) sample(i);
  assert.deepEqual(counts(), [before[0] + 100, before[1] + 2]);
});
test("the same byte count at another resolution, a failed read and an invalid JPEG cannot reuse old pictures", () => {
  const { sample, counts, canvas, cache, fail } = scene();
  for (let i = 0; i < 4; i++) sample();
  canvas.width = 3;
  canvas.height = 7;
  sample();
  assert.equal(counts()[0], 4);
  sample();
  sample();
  sample();
  fail(true);
  sample();
  sample();
  assert.equal(counts()[0], 8);
  fail(false);
  sample();
  sample();
  sample();
  const before = counts()[0];
  const encode = canvas.toDataURL;
  canvas.toDataURL = () => "data:,";
  cache.clear();
  for (let i = 0; i < 6; i++) assert.equal(cache.encode(canvas), "data:,");
  canvas.toDataURL = encode;
  sample();
  assert.equal(counts()[0], before + 1);
});
