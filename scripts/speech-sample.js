// Only for the pinned, public WAV fixtures in check-gigaam and check-whisper.
// Retry a failed GET, never a recognition request or a checksum failure.
const { setTimeout: delay } = require("node:timers/promises");

const transient = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
  "ETIMEDOUT",
  "ECONNRESET",
  "EAI_AGAIN",
]);

async function speechSample(
  url,
  { signal = AbortSignal.timeout(60000), get = fetch, wait = delay } = {},
) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await get(url, { signal, redirect: "error" });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      await response.body?.cancel();
      if (![502, 503, 504].includes(response.status) || attempt === 3)
        throw Error("Public sample returned " + response.status);
    } catch (error) {
      signal.throwIfAborted();
      if (attempt === 3 || !transient.has(error.cause?.code)) throw error;
    }
    console.warn(
      "Temporary speech sample download failure. Retrying the same URL.",
    );
    await wait(attempt * 1000, undefined, { signal });
  }
}

module.exports = { speechSample };
