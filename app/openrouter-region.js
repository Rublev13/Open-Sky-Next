// A fixed allowlist shared by setup, discovery, the CLI and the bar.
// An unsupported or misspelled setting must not select another region.
function routerRoot(live = false) {
  const region = (process.env.OPENSKY_OPENROUTER_REGION || "global")
    .trim()
    .toLowerCase();
  if (region === "global") return "https://openrouter.ai/api/v1";
  if (region !== "eu")
    throw Error("Set OPENSKY_OPENROUTER_REGION to eu or global.");
  if (live)
    throw Error(
      "OpenRouter EU requires a standard model. Select a model without Live conversation.",
    );
  return "https://eu.openrouter.ai/api/v1";
}
module.exports = { routerRoot };
