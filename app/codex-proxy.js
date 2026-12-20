// Read only the current Windows user's manual proxy. Never fetch PAC
// scripts, send credentials, or change global proxy or process settings.
function windowsProxy() {
  const ffi = require("koffi");
  const config = ffi.struct({
    autoDetect: "int",
    pac: "void *",
    proxy: "void *",
    bypass: "void *",
  });
  const read = ffi
    .load(
      require("node:path").join(
        process.env.SystemRoot,
        "System32",
        "winhttp.dll",
      ),
    )
    .func("WinHttpGetIEProxyConfigForCurrentUser", "int", [
      ffi.out(ffi.pointer(config)),
    ]);
  const free = ffi.load("kernel32.dll").func("void *GlobalFree(void *)");
  const value = {};
  if (!read(value)) return;
  try {
    if (!value.pac && value.proxy)
      return {
        server: ffi.decode.string16(value.proxy),
        bypass: value.bypass ? ffi.decode.string16(value.bypass) : "",
      };
  } finally {
    for (const ptr of [value.pac, value.proxy, value.bypass])
      if (ptr) free(ptr);
  }
}
function endpoint(value) {
  if (
    !/^(?:https?:\/\/)?(?:[a-z\d][a-z\d.-]*|\[[\da-f:]+\]):\d{1,5}$/i.test(
      value,
    )
  )
    return;
  const url = new URL(value.includes("://") ? value : "http://" + value);
  if (url.port !== "0") return url.origin;
}
function applyProxy(env, read = windowsProxy) {
  // CLI overrides always take precedence, including an explicit opt-out.
  if (Object.keys(env).some((key) => /^(https?|all)_proxy$/i.test(key))) return;
  try {
    const manual = read();
    if (!manual?.server) return;
    const entries = manual.server
      .trim()
      .split(/\s*;\s*/)
      .filter(Boolean);
    let https, http;
    if (entries.length === 1 && !entries[0].includes("=")) {
      https = http = endpoint(entries[0]);
    } else {
      const used = new Set();
      for (const entry of entries) {
        const m = /^(http|https)=(.+)$/i.exec(entry);
        if (!m || used.has(m[1].toLowerCase())) return;
        used.add(m[1].toLowerCase());
        const proxy = endpoint(m[2]);
        if (!proxy) return;
        if (m[1].toLowerCase() === "http") http = proxy;
        else https = proxy;
      }
    }
    if (!https) return;
    const key =
      Object.keys(env).find((key) => /^no_proxy$/i.test(key)) || "NO_PROXY";
    const exclude = new Set(["localhost", "127.0.0.1", "::1"]);
    for (const name of (manual.bypass || "").split(/[;\s]+/)) {
      if (!name || name.toLowerCase() === "<local>") continue;
      if (name === "*") {
        return;
      }
      if (!/^(?:\*\.)?[a-z\d.-]+$/i.test(name)) return;
      exclude.add(name.replace(/^\*\./, "."));
    }
    if (env[key]) exclude.add(env[key]);
    env[key] = [...exclude].join(",");
    env.HTTPS_PROXY = https;
    if (http) env.HTTP_PROXY = http;
  } catch {
    // An unsupported setting or unavailable WinHTTP must not block launch.
  }
}
// Only used by the fixed HTTPS WebSocket endpoints. Local models and the
// rest of the process keep their own transport. Node handles CONNECT and
// certificate verification; only an authority ever goes in the tunnel request.
function liveAgent(
  env = process.env,
  read = process.platform === "win32" ? windowsProxy : () => {},
) {
  const copy = {};
  for (const [k, v] of Object.entries(env))
    if (/^(https?|all|no)_proxy$/i.test(k)) copy[k.toUpperCase()] = v;
  applyProxy(copy, read);
  if (!copy.HTTPS_PROXY) return;
  try {
    const url = new URL(copy.HTTPS_PROXY);
    if (
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      url.port === "0"
    )
      return;
    return new (require("node:https").Agent)({
      keepAlive: false,
      proxyEnv: { HTTPS_PROXY: url.origin, NO_PROXY: copy.NO_PROXY || "" },
    });
  } catch {
    // Unknown proxy formats are never sent to the server or shown in an error.
  }
}
module.exports = { applyProxy, windowsProxy, liveAgent };
