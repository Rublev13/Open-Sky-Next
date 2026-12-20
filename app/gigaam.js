// Local Russian / English speech. The child has no network listener. It
// accepts only bounded PCM frames and serializes access to the GGUF session.
const { spawn } = require("node:child_process");
const { statSync } = require("node:fs");
const path = require("node:path");

const model = "gigaam-v4-e2e-rnnt-Q8_0.gguf";
const digest =
  "debd6179b9948beba5c60c0944285e577f732610dd50dee1233884e4b46e3e29";
const program = require("./local-files").speechProgram();
const stopped = "GigaAM stopped. Check the local speech files and try again.";
const failed = "GigaAM could not recognize the audio.";
function supports(language) {
  return ["ru", "en", "auto"].includes(language);
}
function selected(config, language = config.language || "auto", locale = "") {
  const russian = language === "ru" || (language === "auto" && locale === "ru");
  return (
    supports(language) &&
    (config.gigaam === true || (config.gigaam == null && russian))
  );
}

// The app's wave() writes PCM16 with a 44-byte header. Direct voice
// providers use 24 kHz for local confirmation questions. Downsample those
// here. No audio from the microphone is written to the filesystem.
function samples(wav) {
  const prefix = "data:audio/wav;base64,";
  if (
    typeof wav !== "string" ||
    !wav.startsWith(prefix) ||
    wav.length > 2000000
  )
    throw Error(failed);
  const bytes = Buffer.from(wav.slice(prefix.length), "base64");
  if (
    bytes.length <= 44 ||
    bytes.length % 2 ||
    bytes.toString("latin1", 0, 4) !== "RIFF" ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString("latin1", 8, 16) !== "WAVEfmt " ||
    bytes.readUInt32LE(16) !== 16 ||
    bytes.readUInt16LE(20) !== 1 ||
    bytes.readUInt16LE(22) !== 1 ||
    bytes.readUInt16LE(32) !== 2 ||
    bytes.readUInt32LE(28) !== 2 * bytes.readUInt32LE(24) ||
    bytes.readUInt16LE(34) !== 16 ||
    bytes.toString("latin1", 36, 40) !== "data" ||
    bytes.readUInt32LE(40) !== bytes.length - 44
  )
    throw Error(failed);
  const rate = bytes.readUInt32LE(24);
  const audio = bytes.subarray(44);
  if (![16000, 24000].includes(rate) || audio.length > rate * 60)
    throw Error(failed);
  if (rate === 16000) return audio;
  // Each pair of output samples spans three input samples.
  if (audio.length % 6) throw Error(failed);
  const out = Buffer.alloc((audio.length / 3) * 2);
  for (let i = 0, j = 0; i < audio.length; i += 6, j += 4) {
    const mid = audio.readInt16LE(i + 2);
    out.writeInt16LE(Math.round((2 * audio.readInt16LE(i) + mid) / 3), j);
    out.writeInt16LE(
      Math.round((mid + 2 * audio.readInt16LE(i + 4)) / 3),
      j + 2,
    );
  }
  return out;
}

class GigaAM {
  constructor(dir, launch = spawn) {
    this.dir = dir;
    this.launch = launch;
  }
  available() {
    try {
      const binary = statSync(path.join(this.dir, program));
      const weights = statSync(path.join(this.dir, model));
      return (
        binary.isFile() &&
        binary.size > 0 &&
        weights.isFile() &&
        weights.size === 255076352
      );
    } catch {
      return false;
    }
  }
  start() {
    if (this.closed) return Promise.reject(Error(stopped));
    if (this.connection) return this.connection.ready.promise;
    const ready = Promise.withResolvers();
    const env = {};
    for (const key of [
      "SystemRoot",
      "WINDIR",
      "TEMP",
      "TMP",
      "NUMBER_OF_PROCESSORS",
    ])
      if (process.env[key]) env[key] = process.env[key];
    let child;
    try {
      child = this.launch(path.join(this.dir, program), [], {
        cwd: this.dir,
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
        shell: false,
        env,
      });
    } catch {
      return Promise.reject(Error(stopped));
    }
    const link = (this.connection = {
      child,
      ready,
      queue: [],
      started: false,
    });
    const lost = () => this.disconnect(link);
    link.timer = setTimeout(lost, 30000);
    child.once("error", lost);
    child.once("exit", lost);
    child.stdin.on("error", lost);
    child.stdout.on("error", lost);
    child.stdout.on("end", lost);
    let response = Buffer.alloc(0);
    child.stdout.on("data", (chunk) => {
      if (this.connection !== link) return;
      response = Buffer.concat([response, chunk]);
      if (response.length < 4) return;
      if (!link.started) {
        if (response.length !== 4 || response.toString("latin1") !== "OSN1")
          return lost();
        response = Buffer.alloc(0);
        link.started = true;
        clearTimeout(link.timer);
        ready.resolve();
        return;
      }
      const job = link.active;
      if (!job) return lost();
      const length = response.readUInt32LE();
      if (length > 65536 && length !== 0xffffffff) return lost();
      const size = length === 0xffffffff ? 0 : length;
      if (response.length < 4 + size) return;
      if (response.length !== 4 + size) return lost();
      clearTimeout(link.timer);
      link.active = null;
      job.signal?.removeEventListener("abort", job.cancel);
      if (length === 0xffffffff) job.reject(Error(failed));
      else job.resolve(response.toString("utf8", 4));
      response = Buffer.alloc(0);
      this.pump(link);
    });
    return ready.promise;
  }
  async transcribe(wav, signal) {
    signal?.throwIfAborted();
    const pcm = samples(wav);
    await this.start();
    signal?.throwIfAborted();
    const link = this.connection;
    if (!link?.started || link.queue.length >= 4) throw Error(stopped);
    const job = Object.assign(Promise.withResolvers(), { pcm, signal });
    // An in-flight result must be drained even after cancellation, or
    // it could become the next command's answer.
    job.cancel = () => {
      const i = link.queue.indexOf(job);
      if (i >= 0) link.queue.splice(i, 1);
      job.reject(signal.reason);
    };
    signal?.addEventListener("abort", job.cancel, { once: true });
    link.queue.push(job);
    this.pump(link);
    return job.promise;
  }
  pump(link) {
    if (this.connection !== link || link.active || !link.queue.length) return;
    const job = (link.active = link.queue.shift());
    const header = Buffer.alloc(4);
    header.writeUInt32LE(job.pcm.length);
    link.timer = setTimeout(() => this.disconnect(link), 30000);
    try {
      link.child.stdin.write(Buffer.concat([header, job.pcm]));
      job.pcm = null;
    } catch {
      this.disconnect(link);
    }
  }
  disconnect(link) {
    if (!link || this.connection !== link) return;
    this.connection = null;
    clearTimeout(link.timer);
    link.ready.reject(Error(stopped));
    for (const job of [link.active, ...link.queue])
      if (job) {
        job.signal?.removeEventListener("abort", job.cancel);
        job.reject(Error(stopped));
      }
    link.child.stdin.destroy();
    link.child.kill();
  }
  close() {
    this.closed = true;
    this.disconnect(this.connection);
  }
}
module.exports = {
  GigaAM,
  model,
  digest,
  program,
  selected,
  supports,
  samples,
};
