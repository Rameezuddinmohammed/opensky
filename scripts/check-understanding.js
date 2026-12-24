// Opt-in. Does Opensky do what somebody asked for? It gives the AI connected
// through Codex a task in a small stand-in app and checks what happened there.
// The app lives in a hidden window. Nothing reads or controls the real desktop,
// and only pictures of the stand-in and the requests in this folder are sent.
// npm run test:understanding -- [task …]
const { app } = require("electron");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { Subscription } = require("../app/codex");
const { tasks } = require("./understanding-apps");
const { runTasks, summary } = require("./understanding-run");

const profile = mkdtempSync(join(tmpdir(), "opensky-understanding-"));
app.setPath("userData", profile);
app.dock?.hide();
app.commandLine.appendSwitch("force-device-scale-factor", "1");
async function main() {
  const wanted = process.argv.slice(2).filter((name) => /^[a-z-]+$/.test(name));
  const chosen = tasks.filter(
    ({ id }) => !wanted.length || wanted.includes(id),
  );
  if (!chosen.length) throw Error("Choose from " + tasks.map((t) => t.id));
  const makeClient = (callbacks) =>
    new Subscription(null, {
      provider: "chatgpt",
      model: process.env.OPENSKY_MODEL,
      language: "auto",
      preferences: process.env.OPENSKY_PREFERENCES || "",
      ...callbacks,
    });
  const results = await runTasks(chosen, makeClient, (result) =>
    console.log(JSON.stringify(result)),
  );
  console.log(JSON.stringify(summary(results)));
}
app
  .whenReady()
  .then(main)
  .then(
    () => 0,
    (error) => {
      console.error(error.message);
      return 1;
    },
  )
  .then((code) => {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    app.exit(code);
  });
app.on("window-all-closed", () => {});
