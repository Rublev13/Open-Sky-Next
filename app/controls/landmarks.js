// Small vision models sometimes default to the middle of the screen.
// Derive optional geometric cues solely from the pixels of the existing
// frame. No UI tree, labels, extra capture, chosen target or click here.
const colors = [
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
  "pink",
];
function color(r, g, b) {
  const high = Math.max(r, g, b),
    low = Math.min(r, g, b),
    range = high - low;
  if (high < 90 || range < 65 || range < high * 0.38) return 0;
  let hue =
    60 *
    (high === r
      ? (g - b) / range
      : high === g
        ? 2 + (b - r) / range
        : 4 + (r - g) / range);
  if (hue < 0) hue += 360;
  return hue < 15 || hue >= 345
    ? 1
    : hue < 42
      ? 2
      : hue < 70
        ? 3
        : hue < 164
          ? 4
          : hue < 198
            ? 5
            : hue < 254
              ? 6
              : hue < 293
                ? 7
                : 8;
}
// Count connected patches on a bounded grid. Ignore thin borders,
// wallpaper, text fragments and irregular shapes.
function landmarks({ width, height }, pixels, includeBounds = false) {
  if (
    ![width, height].every(
      (n) => Number.isSafeInteger(n) && n >= 32 && n <= 4096,
    ) ||
    pixels?.length !== 4 * width * height
  )
    return [];
  const step = Math.ceil(Math.max(width, height) / 512);
  const w = Math.floor(width / step),
    h = Math.floor(height / step),
    stride = w + 2;
  const grid = new Uint8Array(stride * (h + 2)),
    queue = new Int32Array(w * h);
  const half = Math.floor(step / 2);
  for (let y = 0; y < h; y++) {
    let i = 4 * ((y * step + half) * width + half);
    for (let x = 0; x < w; x++, i += 4 * step)
      if (pixels[i + 3] === 255)
        grid[(y + 1) * stride + x + 1] = color(
          pixels[i + 2],
          pixels[i + 1],
          pixels[i],
        );
  }
  const found = [];
  function take(p, c) {
    if (grid[p] === c) {
      grid[p] = 0;
      queue[end++] = p;
    }
  }
  let end;
  for (let i = stride + 1; i < grid.length - stride; i++) {
    const c = grid[i];
    if (!c) continue;
    let left = w,
      right = 0,
      top = h,
      bottom = 0;
    end = 0;
    take(i, c);
    for (let j = 0; j < end; j++) {
      const p = queue[j],
        x = (p % stride) - 1,
        y = Math.floor(p / stride) - 1;
      left = Math.min(x, left);
      right = Math.max(x + 1, right);
      top = Math.min(y, top);
      bottom = Math.max(y + 1, bottom);
      take(p - 1, c);
      take(p + 1, c);
      take(p - stride, c);
      take(p + stride, c);
    }
    const dx = right - left,
      dy = bottom - top;
    if (
      dx < 6 ||
      dy < 5 ||
      dx > w * 0.55 ||
      dy > h * 0.45 ||
      dx > dy * 14 ||
      dy > dx * 1.6 ||
      end < dx * dy * 0.7
    )
      continue;
    const label = [
      colors[c - 1],
      Math.round((500 * (left + right) * step) / width),
      Math.round((500 * (top + bottom) * step) / height),
    ];
    if (includeBounds) label.push([left, top, right, bottom]);
    found.push(label);
    if (found.length > 16) return [];
  }
  return found;
}
function visualHint(frame, text, decode) {
  if (
    !/\b(?:click|tap|select|choose|button)\b|(?:нажм|нажать|клик|щёлк|щелк|выбер|кнопк)/iu.test(
      text,
    ) ||
    !/^data:image\/(?:png|jpeg);base64,/.test(frame)
  )
    return "";
  try {
    const img = decode(frame);
    const boxes = landmarks(img.getSize(), img.toBitmap());
    return boxes.length
      ? "Colored rectangles measured in this image as [color, center x, center y] on the 0..1000 grid: " +
          JSON.stringify(boxes) +
          ". Use the measured center only if the matching object is the requested target."
      : "";
  } catch {
    return "";
  }
}
// Compare at most 16 numeric regions. Never retain the pre-click image or
// treat a colour change as proof of a completed task.
function clickRegions(frame, decode) {
  if (!decode || !/^data:image\/(?:png|jpeg);base64,/.test(frame)) return;
  try {
    const img = decode(frame);
    const size = img.getSize();
    if (size.width > 4096 || size.height > 4096) return;
    const boxes = landmarks(size, img.toBitmap(), true);
    if (boxes.length) return { ...size, boxes };
  } catch {
    // The full image is still available to the model.
  }
}
function atPoint(regions, point) {
  const match = regions?.boxes.filter(
    ([, x, y]) => Math.abs(x - point.x) <= 6 && Math.abs(y - point.y) <= 6,
  );
  return match?.length === 1 ? match[0] : undefined;
}
function clickObservation(frame, point, decode, previous) {
  if (!point) return "";
  const current = clickRegions(frame, decode);
  const target = atPoint(current, point);
  if (!target) return "";
  const [color, x, y, bounds] = target;
  const before = atPoint(previous, point);
  if (
    before &&
    current.width === previous.width &&
    current.height === previous.height &&
    bounds.every((value, i) => Math.abs(value - before[3][i]) <= 1) &&
    before[0] !== color
  ) {
    return (
      "Pixel measurements at the clicked rectangle (" +
      x +
      ", " +
      y +
      ") show a change from " +
      before[0] +
      " before the click to " +
      color +
      " after it. Its position and size match. Use this evidence only for the visible color of this rectangle."
    );
  }
  return (
    "After the click the rectangle at (" +
    x +
    ", " +
    y +
    ") in the latest image is " +
    color +
    ". This describes its visible color only."
  );
}
module.exports = { landmarks, visualHint, clickRegions, clickObservation };
