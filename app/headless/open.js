// Headless replacement for openProgram in main.js. Names are checked against
// fixed tables and nothing goes through a shell.
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { folders, programs } = require("../commands");
const {
  windowsApps,
  openWindowsApp,
  systemProgram,
} = require("../windows-apps");

const folderNames = {
  desktop: "Desktop",
  downloads: "Downloads",
  documents: "Documents",
  pictures: "Pictures",
  videos: "Videos",
};
const launchers = { darwin: "/usr/bin/open" };

function detach(file, args, run = spawn) {
  return new Promise((resolve, reject) => {
    const child = run(file, args, {
      detached: true,
      stdio: "ignore",
    });
    child.once("error", () =>
      reject(Error("Could not open " + path.basename(file) + ".")),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function createOpen({
  platform = process.platform,
  driver,
  home = os.homedir(),
  exec = promisify(execFile),
  run = spawn,
  openApp = openWindowsApp,
} = {}) {
  const mac = platform === "darwin";
  const launcher =
    platform === "win32"
      ? systemProgram("explorer.exe")
      : launchers[platform] || "xdg-open";
  return async function open(name) {
    if (folders.includes(name)) {
      const folder = mac && name === "videos" ? "Movies" : folderNames[name];
      const dir = path.join(home, folder);
      let directory = false;
      try {
        directory = fs.statSync(dir).isDirectory();
      } catch {
        // A missing or unreadable folder has the same user-facing error.
      }
      if (!directory) throw Error("Could not open the " + name + " folder.");
      // explorer.exe exits with 1 even on success, so don't wait on it.
      if (mac) await exec(launcher, [dir]);
      else await detach(launcher, [dir], run);
      return;
    }
    // The same allowlisted launcher as the app, so validate() and open agree.
    if (platform === "win32" && windowsApps.includes(name))
      return openApp(name);
    if (!Object.hasOwn(programs, name)) throw Error("Unsupported app");
    if (platform === "linux") return driver.launch(name);
    const target = programs[name][mac ? 0 : 1];
    if (mac) await exec(launcher, ["-a", target]);
    else if (target.endsWith(".exe"))
      await detach(systemProgram(target), [], run);
    else await detach(launcher, [target], run);
  };
}

module.exports = { createOpen };
