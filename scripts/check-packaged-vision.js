// Electron loads entry points via its own bootstrap. Use the same image
// decoder and rectangle measurements as the application, in a fresh profile.
const { app } = require("electron");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { checkButton } = require("./check-local-action");

app.setPath("userData", mkdtempSync(join(tmpdir(), "osn-vision-")));
app.dock?.hide();
app
  .whenReady()
  .then(async () => {
    const [folder, programs] = process.argv.slice(2);
    if (!folder || !programs) throw Error("Supply model and llama folders.");
    await checkButton(["here", folder, programs]);
  })
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
