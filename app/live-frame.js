// The renderer still samples and draws every video frame. Only idle Gemini
// video may reuse the encoding of an identical scaled image. Nothing here
// decides whether a frame is sent or whether an action is safe.
class LiveFrame {
  clear() {
    this.last = this.stable = this.transient = null;
    this.repeats = this.width = this.height = 0;
  }
  pixels(canvas) {
    const { width, height } = canvas;
    try {
      const { data } = canvas
        .getContext("2d")
        .getImageData(0, 0, width, height);
      if (data.byteLength === width * height * 4)
        return new Uint32Array(data.buffer, data.byteOffset, width * height);
    } catch {
      // A GPU readback can fail even though JPEG encoding works.
    }
    return null;
  }
  same(a, b) {
    if (!b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  encode(canvas) {
    const { width, height } = canvas;
    if (width !== this.width || height !== this.height) {
      this.clear();
      this.width = width;
      this.height = height;
    }
    const jpeg = () => canvas.toDataURL("image/jpeg", 0.78);
    const valid = (value) =>
      value.startsWith("data:image/jpeg;base64,") && value.length > 23;
    if (!this.stable) {
      const data = jpeg();
      if (!valid(data)) {
        this.clear();
        return data;
      }
      this.repeats = data === this.last ? this.repeats + 1 : 1;
      this.last = data;
      if (this.repeats >= 3) {
        const pixels = this.pixels(canvas);
        if (pixels) this.stable = { pixels, data };
        else this.clear();
      }
      return data;
    }
    const pixels = this.pixels(canvas);
    if (!pixels) {
      this.clear();
      return jpeg();
    }
    if (this.same(pixels, this.stable.pixels)) {
      this.transient = null;
      return this.stable.data;
    }
    if (this.same(pixels, this.transient?.pixels)) {
      this.stable = this.transient;
      this.last = this.stable.data;
      this.transient = null;
      return this.stable.data;
    }
    // A one-frame notification can disappear. Keep the old image for just
    // one more comparison. Two changes mean motion, so stop reading pixels.
    const data = jpeg();
    if (this.transient || !valid(data)) this.clear();
    else this.transient = { pixels, data };
    return data;
  }
}
if (typeof module !== "undefined") module.exports = { LiveFrame };
