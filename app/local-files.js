// Match electron-builder's ${os} and ${arch}. A development build must
// never try to start a binary from a different operating system.
const system = (platform = process.platform) =>
  ({ darwin: "mac", linux: "linux", win32: "win" })[platform];

const target = (platform = process.platform, arch = process.arch) =>
  (system(platform) ?? platform) + "-" + arch;

const speechProgram = (platform = process.platform) =>
  platform === "win32" ? "gigaam.exe" : "gigaam";

const bundlesGiga = (platform = process.platform, arch = process.arch) =>
  ["mac-x64", "mac-arm64", "linux-x64", "win-x64"].includes(
    target(platform, arch),
  );

module.exports = { system, target, speechProgram, bundlesGiga };
