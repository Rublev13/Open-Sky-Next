const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { statSync, realpathSync } = require("node:fs");
const { win32: path } = require("node:path");

const office = (exe) => [
  "Microsoft Office/root/Office16/" + exe,
  "Microsoft Office/Office16/" + exe,
];
const chrome = {
  label: "Google Chrome",
  paths: ["Google/Chrome/Application/chrome.exe"],
  user: "Google/Chrome/Application/chrome.exe",
};
const apps = {
  chrome,
  "new chrome window": chrome,
  firefox: {
    label: "Mozilla Firefox",
    paths: ["Mozilla Firefox/firefox.exe"],
    user: "Mozilla Firefox/firefox.exe",
  },
  brave: {
    label: "Brave",
    paths: ["BraveSoftware/Brave-Browser/Application/brave.exe"],
    user: "BraveSoftware/Brave-Browser/Application/brave.exe",
  },
  steam: { label: "Steam", paths: ["Steam/steam.exe"] },
  telegram: {
    label: "Telegram",
    paths: ["Telegram Desktop/Telegram.exe"],
    roaming: "Telegram Desktop/Telegram.exe",
  },
  taskmanager: { label: "Task Manager", system: "System32/Taskmgr.exe" },
  paint: { label: "Paint", system: "System32/mspaint.exe" },
  edge: {
    label: "Microsoft Edge",
    paths: ["Microsoft/Edge/Application/msedge.exe"],
  },
  word: { label: "Word", paths: office("WINWORD.EXE") },
  excel: { label: "Excel", paths: office("EXCEL.EXE") },
  powerpoint: { label: "PowerPoint", paths: office("POWERPNT.EXE") },
  vscode: {
    label: "VS Code",
    paths: ["Microsoft VS Code/Code.exe"],
    user: "Programs/Microsoft VS Code/Code.exe",
  },
  whatsapp: {
    label: "WhatsApp",
    id: "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App",
  },
  teams: { label: "Teams", id: "MSTeams_8wekyb3d8bbwe!MSTeams" },
};
const windowsApps = Object.freeze(Object.keys(apps));

// Never use PATH or the directory next to a portable build for a Windows
// component. The executable names here come only from the fixed app table.
function systemProgram(name, root = process.env.SystemRoot || "C:\\Windows") {
  if (
    typeof root !== "string" ||
    !/^[a-z]:[\\/]/i.test(root) ||
    root.split(/[\\/]/).includes("..")
  )
    throw Error("Invalid Windows directory.");
  if (name === "explorer.exe") return path.join(root, name);
  if (name === "calc.exe" || name === "notepad.exe")
    return path.join(root, "System32", name);
  throw Error("Unsupported app");
}

function isFile(file) {
  try {
    // Do not follow an install directory or executable redirected elsewhere.
    return (
      statSync(file).isFile() &&
      realpathSync.native(file).toLowerCase() === file.toLowerCase()
    );
  } catch {
    return false;
  }
}

let getPackages;
function registered(family) {
  // A size query checks registration for this user without listing their apps.
  getPackages ??= require("koffi")
    .load("kernel32.dll")
    .func(
      "int GetPackagesByPackageFamily(const char16_t *, void *, void *, void *, void *)",
    );
  const count = Buffer.alloc(4);
  const result = getPackages(family, count, null, Buffer.alloc(4), null);
  return result === 122 && count.readUInt32LE() > 0; // ERROR_INSUFFICIENT_BUFFER
}

// No PATH search. Only fixed locations or an exact packaged app ID can launch.
async function openWindowsApp(
  name,
  {
    env = process.env,
    exists = isFile,
    installed = registered,
    run = spawn,
  } = {},
) {
  if (!windowsApps.includes(name)) throw Error("Unsupported app");
  const app = apps[name];
  const candidates = [];
  const add = (root, relative) => {
    if (/^[a-z]:[\\/]/i.test(root) && !root.split(/[\\/]/).includes(".."))
      candidates.push(path.join(root, relative));
  };
  const args = [];
  if (name === "new chrome window") args.push("--new-window", "about:blank");
  if (app.id) {
    try {
      if (installed(app.id.split("!")[0])) add(env.SystemRoot, "explorer.exe");
    } catch {
      throw Error("Could not check whether " + app.label + " is installed.");
    }
    args.push("shell:AppsFolder\\" + app.id);
  } else if (app.system) {
    add(env.SystemRoot, app.system);
  } else {
    for (const root of new Set([
      env.ProgramFiles,
      env.ProgramW6432,
      env["ProgramFiles(x86)"],
    ]))
      for (const relative of app.paths) add(root, relative);
    if (app.user) add(env.LOCALAPPDATA, app.user);
    if (app.roaming) add(env.APPDATA, app.roaming);
  }
  const file = candidates.find(exists);
  if (!file)
    throw Error(
      app.label + " was not found in a standard Windows installation.",
    );
  try {
    const child = run(file, args, {
      detached: true,
      stdio: "ignore",
      shell: false,
    });
    await once(child, "spawn");
    child.unref();
  } catch {
    // A spawn error can contain the user's full installation path.
    throw Error("Could not open " + app.label + ".");
  }
}

module.exports = { windowsApps, openWindowsApp, systemProgram };
