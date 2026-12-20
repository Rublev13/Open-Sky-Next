const test = require("node:test");
const assert = require("node:assert/strict");
const {
  landmarks,
  visualHint,
  clickRegions,
  clickObservation,
} = require("../app/controls/landmarks");
function fixture(width = 800, height = 480) {
  const pixels = Buffer.alloc(4 * width * height, 255);
  const rect = (left, top, w, h, bgra) => {
    for (let i = top; i < top + h; i++)
      pixels.fill(
        Buffer.from(bgra),
        4 * (i * width + left),
        4 * (i * width + left + w),
      );
  };
  return {
    rect,
    getSize: () => ({ width, height }),
    toBitmap: () => pixels,
    read: () => landmarks({ width, height }, pixels),
  };
}
const blue = [250, 48, 12, 255],
  red = [24, 17, 218, 255],
  neutral = [121, 121, 121, 255];
test("rectangles keep independent X/Y scaling and tolerate text and rounding", () => {
  for (const [w, h] of [
    [800, 480],
    [1440, 810],
    [1080, 1920],
    [3840, 2160],
  ]) {
    const f = fixture(w, h);
    const x = Math.round(w * 0.7),
      y = Math.round(h * 0.3);
    f.rect(x - 100, y - 44, 200, 88, blue);
    f.rect(x - 30, y - 7, 60, 14, neutral);
    f.rect(20, 20, 80, 40, red);
    const boxes = f.read();
    assert.equal(boxes.length, 2);
    const [, cx, cy] = boxes.find((b) => b[0] === "blue");
    assert.ok(Math.abs(cx - 700) < 6 && Math.abs(cy - 300) < 6);
    assert.ok(boxes.some((b) => b[0] === "red"));
  }
});
test("no landmarks from grayscale, transparent overlays, fine lines, a solid background or noisy layouts", () => {
  const f = fixture();
  f.rect(0, 0, 800, 400, blue);
  f.rect(20, 420, 70, 30, neutral);
  f.rect(110, 420, 70, 30, [10, 20, 230, 30]);
  f.rect(240, 420, 260, 6, red);
  assert.deepEqual(f.read(), []);
  for (let i = 0; i < 17; i++) f.rect(5 + i * 45, 440, 20, 20, red);
  assert.deepEqual(f.read(), []);
  assert.deepEqual(landmarks({ width: 1e6, height: 1e6 }, Buffer.alloc(0)), []);
});
test("before and after colours use matching geometry without storing image data", () => {
  const shot = "data:image/jpeg;base64,AA==";
  const point = { x: 500, y: 500 };
  const make = (width, color, size = 800) => {
    const f = fixture(size, 480);
    f.rect((size - width) / 2, 200, width, 80, color);
    return () => f;
  };
  const before = clickRegions(shot, make(120, blue));
  assert.deepEqual(before, {
    width: 800,
    height: 480,
    boxes: [["blue", 500, 500, [170, 100, 230, 140]]],
  });
  const result = clickObservation(shot, point, make(120, red), before);
  assert.match(result, /blue before.*red after/);
  assert.doesNotMatch(result, /Done|success|data:image/i);
  for (const decode of [make(64, red), make(120, red, 820), make(120, blue)])
    assert.doesNotMatch(
      clickObservation(shot, point, decode, before),
      /before/,
    );
  const two = { ...before, boxes: [...before.boxes, ...before.boxes] };
  assert.doesNotMatch(
    clickObservation(shot, point, make(120, red), two),
    /before/,
  );
  assert.equal(clickRegions("https://example.invalid", assert.fail), undefined);
  assert.equal(
    clickRegions(shot, () => fixture()),
    undefined,
  );
  assert.equal(
    clickRegions(shot, () => fixture(4100, 40)),
    undefined,
  );
});
test("post-click colour is measured only for a matching target in the supplied image", () => {
  const data = "data:image/jpeg;base64,AA==";
  const step = { action: "click", x: 700, y: 300 };
  for (const [w, h] of [
    [800, 480],
    [1440, 810],
    [3840, 2160],
  ]) {
    const f = fixture(w, h);
    const x = Math.round(w * 0.7),
      y = Math.round(h * 0.3);
    f.rect(20, 40, 120, 75, red);
    f.rect(x - 80, y - 50, 160, 100, blue);
    const before = clickObservation(data, step, () => f);
    assert.match(before, /blue/i);
    assert.doesNotMatch(before, /red|data:image|success|Done|\bclick again\b/i);
    f.rect(x - 80, y - 50, 160, 100, [25, 160, 30, 255]);
    const after = clickObservation(data, step, () => f);
    assert.match(after, /green/i);
    assert.doesNotMatch(after, /blue|data:image|success|Done|\bclick again\b/i);
    assert.equal(
      clickObservation(data, { ...step, x: 500 }, () => f),
      "",
    );
  }
  assert.equal(
    clickObservation(data, step, () => {
      throw Error("bad image");
    }),
    "",
  );
  assert.equal(
    clickObservation("https://example.invalid", step, assert.fail),
    "",
  );
  assert.equal(clickObservation(data, null, assert.fail), "");
});
test("optional cues use only the current frame and contain neither screen text nor executable actions", () => {
  const f = fixture(),
    data = "data:image/jpeg;base64,AA==";
  f.rect(400, 96, 160, 96, blue);
  const hint = visualHint(data, "Нажми синюю кнопку", () => f);
  assert.match(hint, /\["blue",600,300\]/);
  assert.doesNotMatch(hint, /Нажми|action|data:image/);
  assert.equal(visualHint(data, "Read this document", assert.fail), "");
  assert.equal(
    visualHint("https://example.invalid", "Click blue", assert.fail),
    "",
  );
  assert.equal(
    visualHint(data, "Click blue", () => {
      throw Error("No decoder");
    }),
    "",
  );
});
