const { globSync } = require("node:fs");
const { resolve } = require("node:path");

// The inherited CI job supplies a literal (unexpanded) old bundle glob.
// Check only the packaged helper, never a development copy in vendor/.
function packagedFolder(value, platform = process.platform, find = globSync) {
  const legacy =
    /^dist\/mac\*\/Opensky\.app\/Contents\/Resources\/(whisper|llama)$/.exec(
      value,
    );
  if (platform !== "darwin" || !legacy) return resolve(value);
  const { productName } = require("../package.json");
  const matches = find(
    "dist/mac*/" + productName + ".app/Contents/Resources/" + legacy[1],
  );
  if (matches.length !== 1)
    throw Error("Expected exactly one packaged " + legacy[1] + " folder.");
  return resolve(matches[0]);
}
module.exports = { packagedFolder };
