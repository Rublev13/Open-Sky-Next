// Manual, native packaging. Never publish from a build runner. Upload only
// the bytes extracted and checked below, plus a hash for each download.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { version, productName } = require("../package.json");
const root = path.resolve(__dirname, "..");
const output = path.join(root, "dist", version);
const verified = path.join(root, "dist", "verified");
const base = "Open-Sky-Next-" + version + "-";
const targets = {
  "win-x64": ["--win", "nsis", "zip", "--x64"],
  "linux-x64": ["--linux", "AppImage", "deb", "tar.gz", "--x64"],
  "mac-arm64": ["--mac", "dmg", "--arm64", "--config.mac.identity=-"],
  "mac-x64": ["--mac", "dmg", "--x64", "--config.mac.identity=-"],
};
function spec(platform, arch, requested) {
  const name =
    { darwin: "mac", win32: "win", linux: "linux" }[platform] + "-" + arch;
  if (!Object.hasOwn(targets, name) || (requested && requested !== name))
    throw Error("Run the installer build on the target OS and CPU.");
  const suffixes =
    platform === "win32"
      ? ["win-x64-Setup.exe", "win-x64.zip"]
      : platform === "linux"
        ? ["linux-x64.AppImage", "linux-amd64.deb", "linux-x64.tar.gz"]
        : [name + ".dmg"];
  return {
    name,
    args: [
      ...targets[name],
      "--publish",
      "never",
      "--config.directories.output=dist/" + version,
    ],
    files: suffixes.map((f) => base + f),
  };
}
const file = path.join;
function run(exe, args, cwd = root, read = false) {
  return execFileSync(exe, args, {
    cwd,
    encoding: "utf8",
    stdio: read ? ["ignore", "pipe", "inherit"] : "inherit",
    windowsHide: true,
    timeout: 30 * 60 * 1000,
  });
}
function inspect(filePath, magic, at = 0) {
  const h = fs.openSync(filePath, "r");
  try {
    const stat = fs.fstatSync(h);
    assert.ok(stat.isFile() && stat.size > 20 * 1024 * 1024, filePath);
    const bytes = Buffer.alloc(magic.length);
    fs.readSync(h, bytes, 0, bytes.length, at < 0 ? stat.size + at : at);
    assert.equal(bytes.toString("latin1"), magic);
  } finally {
    fs.closeSync(h);
  }
}
// The manual build checks a real local inference once per platform, before
// publishing any files. Unpacked package checks already compare the helpers.
// Never download the 1.9 GB weights during a normal developer build.
let testedModel = false;
function checkPackagedVision(resources, linux) {
  if (
    testedModel ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
    process.env.GITHUB_REPOSITORY !== "Rublev13/Open-Sky-Next" ||
    process.env.GITHUB_EVENT_NAME !== "workflow_dispatch"
  )
    return;
  const args = [
    process.execPath,
    file(__dirname, "start.js"),
    file(__dirname, "check-packaged-vision.js"),
    "--download",
    file(resources, "llama"),
  ];
  if (linux) run("xvfb-run", ["-a", ...args]);
  else run(args[0], args.slice(1));
  testedModel = true;
}

function checkResources(resources, linux = false) {
  const archive = file(resources, "app.asar");
  const metadata = JSON.parse(
    require("@electron/asar")
      .extractFile(archive, "package.json")
      .toString("utf8"),
  );
  assert.equal(metadata.version, version);
  assert.equal(metadata.productName, productName);
  require("./verify-sources").verifySources(
    archive,
    root,
    linux ? ["assets/icon.png", "packaging/omarchy/opensky.lua"] : [],
  );
  const mcp = file(resources, "open-sky-mcp.cjs");
  assert.ok(
    fs
      .readFileSync(mcp)
      .equals(fs.readFileSync(file(root, "bin", "open-sky-mcp.cjs"))),
  );
  const args = [process.execPath, file(__dirname, "check-mcp.js"), mcp];
  if (linux) run("xvfb-run", ["-a", ...args]);
  else run(args[0], args.slice(1));
  require("./gigaam").checkFiles(file(resources, "gigaam"));
  for (const helper of ["llama", "whisper", "gigaam"])
    run(process.execPath, [
      file(__dirname, "check-" + helper + ".js"),
      file(resources, helper),
      ...(helper === "gigaam" ? ["--sample"] : []),
    ]);
  checkPackagedVision(resources, linux);
}
function checkMac([dmg], temp) {
  inspect(dmg, "koly", -512);
  run("hdiutil", ["verify", dmg]);
  const mount = file(temp, "volume");
  fs.mkdirSync(mount);
  run("hdiutil", [
    "attach",
    "-nobrowse",
    "-readonly",
    "-mountpoint",
    mount,
    dmg,
  ]);
  try {
    const bundle = file(mount, productName + ".app");
    const executable = file(bundle, "Contents", "MacOS", productName);
    fs.accessSync(executable, fs.constants.X_OK);
    const arch = process.arch === "x64" ? "x86_64" : "arm64";
    // Darwin lipo treats every argument after -verify_arch as another
    // architecture. Read the actual machine list for each shipped binary.
    for (const binary of [
      executable,
      file(bundle, "Contents/Resources/llama/llama-server"),
      file(bundle, "Contents/Resources/whisper/whisper-server"),
      file(bundle, "Contents/Resources/gigaam/gigaam"),
    ]) {
      const machines = run("lipo", ["-archs", binary], root, true)
        .trim()
        .split(/\s+/);
      assert.ok(machines.includes(arch), binary + " missing " + arch);
    }
    run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", bundle]);
    const entitlements = run(
      "codesign",
      ["--display", "--entitlements", "-", "--xml", bundle],
      root,
      true,
    );
    for (const key of [
      "com.apple.security.cs.disable-library-validation",
      "com.apple.security.device.audio-input",
      "com.apple.security.cs.allow-jit",
    ]) {
      assert.ok(
        entitlements
          .replace(/\s+/g, "")
          .includes("<key>" + key + "</key><true/>"),
        "Missing ad hoc entitlement " + key,
      );
    }
    assert.equal(
      run(
        "plutil",
        [
          "-extract",
          "CFBundleShortVersionString",
          "raw",
          "-o",
          "-",
          file(bundle, "Contents", "Info.plist"),
        ],
        root,
        true,
      ).trim(),
      version,
    );
    checkResources(file(bundle, "Contents", "Resources"));
  } finally {
    run("hdiutil", ["detach", mount]);
  }
}
function checkLinux([image, deb, tar], temp) {
  inspect(image, "\x7fELF");
  inspect(deb, "!<arch>\n");
  inspect(tar, "\x1f\x8b");
  assert.equal(
    run("dpkg-deb", ["--field", deb, "Architecture"], root, true).trim(),
    "amd64",
  );
  assert.equal(
    run("dpkg-deb", ["--field", deb, "Package"], root, true).trim(),
    "open-sky-next",
  );
  assert.equal(
    run("dpkg-deb", ["--field", deb, "Version"], root, true)
      .trim()
      .split("-")[0],
    version,
  );
  const extracted = file(temp, "deb"),
    archive = file(temp, "portable");
  fs.mkdirSync(archive);
  run("dpkg-deb", ["--extract", deb, extracted]);
  run("tar", ["-xzf", tar, "-C", archive]);
  run(image, ["--appimage-extract"], temp, true);
  const desktops = fs
    .readdirSync(file(extracted, "usr/share/applications"))
    .filter((x) => x.endsWith(".desktop"));
  assert.equal(desktops.length, 1);
  for (const base of [
    file(extracted, "usr/share/applications"),
    file(temp, "squashfs-root"),
  ]) {
    const entry = fs
      .readdirSync(base)
      .find((name) => name.endsWith(".desktop"));
    const text = fs.readFileSync(file(base, entry), "utf8");
    assert.match(text, /^Name=Open Sky Next$/m);
    assert.doesNotMatch(text, /--no-sandbox/);
  }
  for (const directory of [
    file(extracted, "opt"),
    archive,
    file(temp, "squashfs-root"),
  ]) {
    const files = fs.globSync("**/resources/app.asar", { cwd: directory });
    assert.equal(files.length, 1);
    const resources = path.dirname(file(directory, files[0]));
    fs.accessSync(file(resources, "..", "open-sky-next"), fs.constants.X_OK);
    fs.accessSync(file(resources, "app.asar.unpacked/app/gnome-portal.py"));
    checkResources(resources, true);
  }
}
async function checkWindows([setup, zip], temp) {
  inspect(setup, "MZ");
  inspect(zip, "PK\x03\x04");
  const unpacked = file(temp, "portable");
  fs.mkdirSync(unpacked);
  run("tar.exe", ["-xf", zip, "-C", unpacked]);
  const resources = file(unpacked, "resources");
  checkResources(resources);
  // Never run an installation or touch the local desktop on a developer PC.
  // The disposable hosted runner also exercises the actual per-user installer.
  if (
    process.env.GITHUB_ACTIONS === "true" &&
    process.env.RUNNER_ENVIRONMENT === "github-hosted"
  ) {
    const installed = file(temp, "installation");
    run(setup, ["/S", "/D=" + installed]);
    for (const part of fs.readdirSync(unpacked, { recursive: true })) {
      const source = file(unpacked, part);
      if (fs.lstatSync(source).isDirectory()) continue;
      assert.equal(
        await sha256(file(installed, part)),
        await sha256(source),
        part,
      );
    }
    for (const root of [unpacked, installed]) {
      run("pwsh", [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        file(__dirname, "test-windows-launch.ps1"),
        "-Root",
        root,
      ]);
    }
    run(process.execPath, [
      file(__dirname, "check-mcp.js"),
      file(installed, "resources/open-sky-mcp.cjs"),
    ]);
    run(file(installed, "Uninstall " + productName + ".exe"), ["/S"]);
    const exe = file(installed, productName + ".exe");
    for (let i = 0; i < 60 && fs.existsSync(exe); i++)
      await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(
      fs.existsSync(exe),
      false,
      "Uninstall left the application behind",
    );
    console.log(
      "The per-user installer matched every portable file. Both launched and uninstall passed.",
    );
  }
}
async function sha256(name) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(name)) hash.update(chunk);
  return hash.digest("hex");
}
// electron-builder 26.18.1 uses makensis.cmd. cross-spawn correctly escapes
// batch arguments, but NSIS then loses the quotes around paths/product names
// with spaces. Use the same checksum-pinned bundle via its native entry point.
// Keep this layout private to this build, without modifying any cached files.
async function nativeNsis(temp) {
  const {
    getMakeNsisPath,
    getNsisElevatePath,
  } = require("app-builder-lib/out/toolsets/windows");
  const version = require("../package.json").build.toolsets.nsis;
  const compiler = await getMakeNsisPath(version);
  if (path.basename(compiler.path) !== "makensis.cmd") return;
  const source = file(path.dirname(compiler.path), "windows");
  const target = file(temp, "nsis");
  fs.cpSync(source, target, {
    recursive: true,
    errorOnExist: true,
    force: false,
  });
  fs.copyFileSync(
    await getNsisElevatePath(version),
    file(target, "elevate.exe"),
  );
  fs.accessSync(file(target, "Bin", "makensis.exe"));
  process.env.ELECTRON_BUILDER_NSIS_DIR = target;
}
async function main() {
  const { name, args, files } = spec(
    process.platform,
    process.arch,
    process.argv[2],
  );
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw Error("Expected a release version.");
  for (const key of Object.keys(process.env))
    if (/^(?:CSC_|WIN_CSC_|APPLE_|GH_TOKEN$|GITHUB_TOKEN$|AZURE_)/i.test(key))
      delete process.env[key];
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
  const temp = fs.mkdtempSync(file(os.tmpdir(), "open-sky-install-"));
  const artifacts = files.map((f) => file(output, f));
  try {
    if (process.platform === "win32") await nativeNsis(temp);
    run(process.execPath, [
      require.resolve("electron-builder/cli.js"),
      ...args,
    ]);
    const inspectTarget = {
      darwin: checkMac,
      win32: checkWindows,
      linux: checkLinux,
    }[process.platform];
    await inspectTarget(artifacts, temp);
    fs.mkdirSync(verified, { recursive: true });
    for (const source of artifacts) {
      const filename = path.basename(source);
      const target = file(verified, filename);
      const digest = await sha256(source);
      fs.copyFileSync(source, target);
      assert.equal(await sha256(target), digest);
      fs.writeFileSync(target + ".sha256", digest + "  " + filename + "\n");
      console.log("Verified", name, digest, filename);
    }
  } finally {
    // Do not remove anything if the read-only disk image is still mounted.
    const mount = file(temp, "volume");
    if (!fs.existsSync(mount) || fs.readdirSync(mount).length === 0)
      fs.rmSync(temp, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
  }
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { spec, inspect, sha256 };
