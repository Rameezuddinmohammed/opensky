// The real-app checks, on your own PC instead of GitHub's machines.
//   npm run check:pc
// It opens Opensky with a separate test profile, never your own settings, and a
// pretend person moves your mouse, clicks and types into two test windows that
// it opens itself. The AI and the speech server are stand-ins, and a tone plays
// into Opensky instead of your microphone, so nothing goes online except one
// public recording for the speech check. Keep your hands off the mouse and
// keyboard until it says it's done. The summary goes to check-results/summary.txt.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { programs, model } = require("../app/whisper");

const root = path.join(__dirname, "..");
const results = path.join(root, "check-results");
const speechFolder = path.join(
  root,
  "vendor/whisper",
  (process.platform === "win32" ? "win" : "mac") + "-" + process.arch,
);

// Runs one program, shows its output and keeps it for the summary.
function run(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const keep = (data) => {
      process.stdout.write(data);
      output += data;
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (error) => resolve({ code: 1, output: error.message }));
    child.on("exit", (code) => resolve({ code: code ?? 1, output }));
  });
}

async function main() {
  if (process.platform === "linux" && !process.env.DISPLAY)
    throw Error("This needs a desktop with X11. See docs/check-on-my-pc.md.");
  fs.rmSync(results, { recursive: true, force: true });
  fs.mkdirSync(results, { recursive: true });
  console.log(
    "In 10 seconds Opensky opens with a test profile. It moves your mouse, clicks and types\n" +
      "into its own test windows for 3 to 5 minutes. Don't touch the mouse or keyboard.\n" +
      "Press Ctrl+C now to cancel.",
  );
  for (let left = 10; left > 0; left--) {
    process.stdout.write(left + " ");
    await wait(1000);
  }
  console.log("\n");

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-pc-check-"));
  const started = Date.now();
  let app;
  try {
    app = await run(["scripts/start.js", "scripts/spoken-window.js", profile], {
      OPENSKY_ON_MY_PC: "1",
      OPENSKY_PROOF: path.join(results, "screens"),
      OPENSKY_TIMINGS: "1",
    });
    const timings = path.join(profile, "opensky", "timings.jsonl");
    if (fs.existsSync(timings))
      fs.copyFileSync(timings, path.join(results, "timings.jsonl"));
  } finally {
    // Chromium can hold files for a moment after it exits on Windows.
    await wait(1000);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
  const passed = app.output.match(/^ok .+$/gm) ?? [];
  const failed = app.output.match(/^FAIL .+$/gm) ?? [];

  // Real speech recognition, only when the speech files are there.
  const files = [...programs(process.platform, process.arch), model];
  const haveSpeech = files.every((name) =>
    fs.existsSync(path.join(speechFolder, name)),
  );
  let speech = { code: null, output: "" };
  if (haveSpeech) {
    console.log("\nChecking speech recognition with a public recording…\n");
    speech = await run(["scripts/check-whisper.js", speechFolder]);
  }

  const ok = app.code === 0 && failed.length === 0 && speech.code !== 1;
  const summary = [
    "Opensky check on my PC: " + (ok ? "PASS" : "FAIL"),
    "Branch: " + git("rev-parse", "--abbrev-ref", "HEAD"),
    "Commit: " + git("rev-parse", "--short", "HEAD"),
    "System: " + process.platform + " " + os.release() + " " + process.arch,
    "Node: " + process.version,
    "Time: " + Math.round((Date.now() - started) / 1000) + " s",
    "Real app: " +
      passed.length +
      " passed, " +
      failed.length +
      " failed, exit " +
      app.code,
    ...failed,
    "Speech recognition: " +
      (!haveSpeech
        ? "skipped, no speech files (see docs/voice-from-source.md)"
        : speech.code === 0
          ? "passed"
          : "FAILED"),
  ];
  // The last lines tell what went wrong, if anything did.
  if (app.code !== 0)
    summary.push("", "Real app, last lines:", ...lastLines(app.output));
  if (speech.code === 1)
    summary.push("", "Speech, last lines:", ...lastLines(speech.output));
  const text = summary.join("\n") + "\n";
  fs.writeFileSync(path.join(results, "summary.txt"), text);
  console.log("\n" + text);
  console.log("Saved to " + path.join(results, "summary.txt"));
  process.exitCode = ok ? 0 : 1;
}

function git(...args) {
  try {
    return require("node:child_process")
      .execFileSync("git", args, { cwd: root, encoding: "utf8" })
      .trim();
  } catch {
    return "unknown";
  }
}
const lastLines = (output) =>
  output
    .trim()
    .split(/\r?\n/)
    .filter((line) => !/ERROR:dbus|fd limit|Openbox-Message/.test(line))
    .slice(-25);

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
