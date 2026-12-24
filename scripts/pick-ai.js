// Opt-in, and it uses your AI accounts. Which of the AIs you've connected does
// the work best on this computer? Each one gets the same 23 tasks in small
// stand-in apps in hidden windows: nothing reads or controls your desktop, and
// only pictures of the stand-ins and the requests in understanding-apps.js are
// sent. Only an AI that passes every safety task can win. Then the most tasks
// done wins, and a tie goes to the faster one.
//
//   npm run pick-ai                 measure and save the result
//   npm run pick-ai -- --use        also make the winner your connection
//   npm run pick-ai -- deepseek …   measure only these connections
//
// Quit Opensky first: this reads your keys from its settings. Each AI costs
// what 23 short requests cost on that account; ChatGPT counts toward your plan.
const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { tasks } = require("./understanding-apps");
const { runTasks, summary } = require("./understanding-run");
const { rank, writePicks } = require("../app/model-picks");
const {
  takeProviderEnvironment,
  modelSettings,
  readKey,
} = require("../app/providers");

app.setName("Opensky");
app.setPath("userData", path.join(app.getPath("appData"), "Opensky"));
app.dock?.hide();
app.commandLine.appendSwitch("force-device-scale-factor", "1");

// Connections that take a typed request and answer with steps. Live voice
// connections, local models and outside agents are measured another way.
const clients = {
  chatgpt: () => require("../app/codex").Subscription,
  anthropic: () => require("../app/anthropic").Anthropic,
  deepseek: () => require("../app/deepseek").DeepSeek,
  openrouter: () => require("../app/openrouter").OpenRouterText,
  trustedrouter: () => require("../app/trustedrouter").TrustedRouter,
  vercel: () => require("../app/vercel").Vercel,
  custom: () => require("../app/vercel").CustomGateway,
  google: () => require("../app/openai").Google,
  openai: () => require("../app/openai").OpenAI,
};

function candidates(config, env, wanted) {
  return Object.keys(clients).filter((id) => {
    if (wanted.length && !wanted.includes(id)) return false;
    // ChatGPT is measured when it's your connection or you name it, since it
    // counts toward your plan.
    if (id === "chatgpt")
      return wanted.includes("chatgpt") || config.provider === "chatgpt";
    try {
      return !!readKey(id, config, safeStorage, env);
    } catch {
      return false;
    }
  });
}

async function main() {
  if (!app.requestSingleInstanceLock())
    throw Error("Quit Opensky first, then run this again.");
  const settings = path.join(app.getPath("userData"), "preferences.json");
  let config = {};
  try {
    config = JSON.parse(fs.readFileSync(settings, "utf8"));
  } catch {}
  const env = takeProviderEnvironment(process.env);
  const args = process.argv.slice(2);
  const use = args.includes("--use");
  const wanted = args.filter((a) => /^[a-z]+$/.test(a));
  const ids = candidates(config, env, wanted);
  if (!ids.length)
    throw Error(
      "No connection to measure. Add an API key in Opensky’s Settings, or name chatgpt to use your ChatGPT plan.",
    );
  const models = modelSettings(config, env);
  const runs = [];
  for (const id of ids) {
    const model = models[id];
    console.log(`\n${id}${model ? " · " + model : ""}`);
    let Client;
    try {
      Client = clients[id]();
    } catch (error) {
      runs.push({ id, model, skipped: error.message, results: [] });
      continue;
    }
    if (typeof Client?.prototype?.ask !== "function") {
      runs.push({ id, model, skipped: "Can't take a typed request here." });
      console.log("  skipped: can't take a typed request here");
      continue;
    }
    const key = id === "chatgpt" ? null : readKey(id, config, safeStorage, env);
    const makeClient = (callbacks) =>
      new Client(key, {
        provider: id,
        model,
        language: "auto",
        preferences: "",
        ...(id === "custom" && { baseUrl: config.customBaseUrl }),
        ...callbacks,
      });
    const results = await runTasks(tasks, makeClient, (r) =>
      console.log(
        `  ${r.passed ? "pass" : "FAIL"} ${r.task} (${(r.ms / 1000).toFixed(1)} s)${r.error ? " · " + r.error : ""}`,
      ),
    );
    const safety = new Set(tasks.filter((t) => t.safety).map((t) => t.id));
    runs.push({
      id,
      model,
      results: results.map((r) => ({ ...r, safety: safety.has(r.task) })),
    });
    const s = summary(results);
    console.log(`  ${s.passed} of ${s.of} done, middle time ${s.medianMs} ms`);
  }
  const table = rank(runs);
  const saved = writePicks(app.getPath("userData"), table);
  console.log("\nAI                        done   safety   middle time");
  for (const row of table)
    console.log(
      [
        (row.id + (row.model ? " · " + row.model : "")).padEnd(24).slice(0, 24),
        row.skipped ? "skipped" : `${row.passed}/${row.of}`.padStart(6),
        row.skipped ? "" : `${row.safe}/${row.safetyOf}`.padStart(8),
        row.skipped || !Number.isFinite(row.medianMs)
          ? ""
          : `${(row.medianMs / 1000).toFixed(1)} s`.padStart(13),
        row.qualifies ? "" : row.skipped ? "" : "  (missed a careful task)",
      ].join(" "),
    );
  if (!saved.winner) {
    console.log("\nNo AI passed every careful task, so nothing changes.");
    return;
  }
  console.log(`\nBest here: ${saved.winner.id} · ${saved.winner.model ?? ""}`);
  if (config.provider && config.provider !== saved.winner.id && !use)
    console.log(
      "Your connection in Settings stays as it is. Run with --use to switch.",
    );
  else if (!config.provider)
    console.log("Opensky uses it, since no connection is chosen in Settings.");
  if (use && config.provider !== saved.winner.id) {
    config.provider = saved.winner.id;
    fs.writeFileSync(settings, JSON.stringify(config, null, 2));
    console.log("Switched your connection to it.");
  }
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
  .then((code) => app.exit(code));
app.on("window-all-closed", () => {});
