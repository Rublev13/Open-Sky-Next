// Build the desktop speech helper from pinned source. No dynamic
// compute plugins, HTTP listener, pip or system Visual C++ runtime.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { availableParallelism, tmpdir } = require("node:os");
const { digest, folder } = require("./native-build");
const { program, model, digest: weights } = require("../app/gigaam");
const { bundlesGiga, target, speechProgram } = require("../app/local-files");

const revision = "fcdf11ce393741db1bf7a84c9d3b6d74c6684866"; // transcribe.cpp 0.6.0
const license = "GigaAM-LICENSE.txt";
const licenses = {
  "transcribe-LICENSE.txt": [
    "LICENSE",
    "86a53633b56f6b029d3cb42158bcc7aac0cdff898aceb13e83b93e368bbc4ac6",
  ],
  "ggml-LICENSE.txt": [
    "ggml/LICENSE",
    "94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d",
  ],
  "miniz-LICENSE.txt": [
    "src/third_party/miniz/LICENSE",
    "6f20fa7672b00e2e975c291df737cf227addf3ad32e36fef3fe0f416e4664d3d",
  ],
  "silero-vad-LICENSE.txt": [
    "src/third_party/silero_vad/LICENSE",
    "2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b",
  ],
};
const checksums = {
  [model]: weights,
  [license]: "d02ed0afc408cb4ed5eb34b233096ad8c3db8b6751cd9385276a6725dbf92925",
  ...Object.fromEntries(
    Object.entries(licenses).map(([name, [, hash]]) => [name, hash]),
  ),
};
const files = [program, ...Object.keys(checksums)];
const matches = (file, hash) =>
  fs.existsSync(file) && digest(fs.readFileSync(file)) === hash;
function checkFiles(dir, expected = checksums, platform = process.platform) {
  const program = speechProgram(platform);
  const found = fs.readdirSync(dir);
  const extra = found.find(
    (name) => name !== program && !Object.hasOwn(expected, name),
  );
  if (extra) throw Error("Unexpected file in gigaam: " + extra);
  for (const name of [program, ...Object.keys(expected)]) {
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || !stat.size)
      throw Error("Missing gigaam component " + name);
    if (name !== program && !matches(file, expected[name]))
      throw Error(name + " does not match its checksum.");
  }
}

async function download(dir, name, url) {
  const target = path.join(dir, name);
  if (matches(target, checksums[name])) return;
  const response = await fetch(url, { signal: AbortSignal.timeout(600000) });
  if (!response.ok)
    throw Error(name + " download failed (" + response.status + ").");
  const data = Buffer.from(await response.arrayBuffer());
  if (digest(data) !== checksums[name])
    throw Error(name + " checksum mismatch.");
  fs.writeFileSync(target, data);
}

async function main() {
  if (!bundlesGiga()) return;
  const windows = process.platform === "win32";
  const mac = process.platform === "darwin";
  const dir = folder("gigaam");
  await download(
    dir,
    model,
    "https://huggingface.co/handy-computer/gigaam-v4-e2e-rnnt-gguf/resolve/442d9ac7b0e71f6db48ad8021600a51bf48509c8/" +
      model,
  );
  await download(
    dir,
    license,
    "https://huggingface.co/ai-sage/GigaAM-v4/resolve/180301a192bb45bc2b2ca122e0d4aab24ffe7a96/LICENSE",
  );
  const native = path.resolve(__dirname, "../native");
  const stamp = path.join(dir, "..", "gigaam-" + target() + ".build");
  const output = path.join(dir, program);
  const id = digest(
    [
      __filename,
      require.resolve("../app/local-files"),
      path.join(native, "gigaam.cpp"),
      path.join(native, "gigaam.cmake"),
    ]
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n"),
  );
  if (
    fs.existsSync(stamp) &&
    fs.existsSync(output) &&
    fs.readFileSync(stamp, "utf8") === id + digest(fs.readFileSync(output)) &&
    Object.keys(licenses).every((name) =>
      matches(path.join(dir, name), checksums[name]),
    )
  ) {
    checkFiles(dir);
    return console.log("The static speech helper is up to date.");
  }
  const work = fs.mkdtempSync(path.join(tmpdir(), "sky-gigaam-"));
  const run = (cmd, args) =>
    execFileSync(cmd, args, { cwd: work, stdio: "inherit", windowsHide: true });
  try {
    run("git", ["init", "-q", "source"]);
    run("git", [
      "-C",
      "source",
      "fetch",
      "--depth",
      "1",
      "--no-tags",
      "https://github.com/handy-computer/transcribe.cpp.git",
      revision,
    ]);
    run("git", ["-C", "source", "checkout", "-q", "--detach", revision]);
    for (const [name, [relative, expected]] of Object.entries(licenses)) {
      const body = fs
        .readFileSync(path.join(work, "source", relative), "utf8")
        .replaceAll("\r\n", "\n");
      if (digest(body) !== expected) throw Error(name + " checksum mismatch.");
      fs.writeFileSync(path.join(dir, name), body);
    }
    run("cmake", [
      "-S",
      "source",
      "-B",
      "build",
      ...(windows
        ? [
            "-A",
            "x64",
            "-DCMAKE_POLICY_DEFAULT_CMP0091=NEW",
            "-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded",
          ]
        : ["-DCMAKE_BUILD_TYPE=Release"]),
      ...(mac
        ? [
            "-DCMAKE_OSX_ARCHITECTURES=" +
              (process.arch === "x64" ? "x86_64" : "arm64"),
            "-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0",
          ]
        : []),
      "-DCMAKE_PROJECT_transcribe_INCLUDE=" + path.join(native, "gigaam.cmake"),
      "-DTRANSCRIBE_BUILD_TESTS=OFF",
      "-DTRANSCRIBE_BUILD_EXAMPLES=OFF",
      "-DTRANSCRIBE_BUILD_TOOLS=OFF",
      "-DTRANSCRIBE_BUILD_SHARED=OFF",
      "-DTRANSCRIBE_METAL=OFF",
      "-DTRANSCRIBE_GGML_BACKEND_DL=OFF",
      ...(process.arch === "x64" ? ["-DTRANSCRIBE_X86_CONSERVATIVE=ON"] : []),
      "-DTRANSCRIBE_INSTALL=OFF",
      "-DGGML_NATIVE=OFF",
      "-DGGML_CCACHE=OFF",
      "-DGGML_OPENMP=OFF",
      "-DGGML_BUILD_TESTS=OFF",
      "-DGGML_BUILD_EXAMPLES=OFF",
    ]);
    run("cmake", [
      "--build",
      "build",
      "--config",
      "Release",
      "--target",
      "gigaam",
      "--parallel",
      String(Math.min(8, availableParallelism())),
    ]);
    const built = path.join(
      work,
      "build/bin",
      windows ? "Release" : "",
      program,
    );
    const data = fs.readFileSync(built);
    if (
      windows &&
      /\b(?:msvcp|vcruntime|vcomp|libomp)\d+[\w.]*\.dll/i.test(
        data.toString("latin1"),
      )
    )
      throw Error("Expected a static GigaAM runtime.");
    fs.copyFileSync(built, output);
    if (!windows) fs.chmodSync(output, 0o755);
    checkFiles(dir);
    fs.writeFileSync(stamp, id + digest(data));
  } finally {
    fs.rmSync(work, { force: true, recursive: true });
  }
}

if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { files, checkFiles, checksums };
