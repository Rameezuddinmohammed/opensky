// Run the 13 Skydive-Arena tasks (MiniSkydive, Apache-2.0) against Opensky
// on your own computer, and keep the scores.
//
//   npm run arena            fetch the tasks once, serve them, record scores
//   npm run arena -- scores  print the saved scores next to the published ones
//   npm run arena -- add <file.json>   record a log saved somewhere else
//
// The tasks are a web page from MiG-NJU/MiniSkydive at one fixed commit. They
// run in your browser from 127.0.0.1; nothing is installed and nothing here
// runs their code outside the browser. Scores stay in .arena/ in this folder.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createHash } = require("node:crypto");
const { spawnSync, spawn } = require("node:child_process");

const source = {
  repo: "https://github.com/MiG-NJU/MiniSkydive.git",
  // Dec 22, 2026. A newer commit can change the tasks and their scoring.
  commit: "1d828838ad9a9900a343149898f28bd771608701",
};
const tasks = [
  ["A1", "cups", "Where’s the Ball?", "Vision"],
  ["A2", "penguin", "Draw a Way Home", "Vision"],
  ["B1", "that", "That One!", "Audio-visual"],
  ["B2", "chorus", "Catch the Chorus", "Audio-visual"],
  ["B3", "foley", "Foley Studio", "Audio-visual"],
  ["C1", "stop", "Not You!", "Collaboration"],
  ["C2", "studio", "Poster Partners", "Collaboration"],
  ["D1", "courier", "Memory Express", "Memory"],
  ["D2", "festival", "Festival Manager", "Memory"],
  ["E1", "duet", "Play a Duet", "Composite"],
  ["E2", "desk", "Deadline Desk", "Composite"],
  ["E3", "mask", "Live Privacy Guard", "Composite"],
  ["E4", "robot", "Conveyor Robot", "Composite"],
].map(([code, id, name, group]) => ({ code, id, name, group }));
// From skydive-arena/README.md at the commit above, in task order A1 to E4.
// The open systems all used DeepSeek-V4.1-Flash; Skydive used its own models.
const published = {
  Skydive: [768, 716, 994, 430, 938, 972, 938, 1000, 982, 754, 989, 799, 311],
  MiniSkydive: [355, 316, 330, 93, 52, 680, 889, 934, 546, 37, 924, 277, 456],
  "Baseline CUA": [227, 406, 130, 0, 13, 347, 841, 753, 426, 11, 847, 209, 246],
  "Open-Skydive": [171, 257, 128, 96, 62, 742, 306, 307, 40, 14, 636, 189, 0],
  Freefall: [163, 241, 0, 10, 0, 450, 627, 285, 132, 2, 469, 226, 0],
};
// What the published runs used. Anything else is a different test.
const fair = { mode: "ladder", role: "agent", lang: "en", seed: "live-01" };
const taskById = new Map(tasks.map((t) => [t.id, t]));

// One saved log from the arena, in either of its two formats.
function readLog(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error("This isn’t a Skydive-Arena log.");
  }
  if (!data || typeof data !== "object") throw Error("Empty log.");
  // A1 is its own page with its own log.
  if (typeof data.game === "string" && data.game.endsWith("-cups")) {
    const score = Number(data.score);
    return check({
      code: "A1",
      id: "cups",
      role: data.player?.type,
      mode: data.mode,
      seed: data.seedBase,
      lang: null,
      score,
      complete: data.mode !== "ladder" || data.rounds?.length === 10,
      date: data.endedAt || data.startedAt,
      edition: data.version,
    });
  }
  const task = taskById.get(data.id);
  if (!task) throw Error("This log is for a task that isn’t in the list.");
  // A whole ladder saves every level; a single round saves one.
  const series = Array.isArray(data.rounds);
  return check({
    code: task.code,
    id: task.id,
    role: data.role,
    mode: data.mode,
    seed: data.seed,
    lang: data.lang,
    score: Number(series ? data.average : data.score),
    complete: series ? data.complete !== false : !data.voided,
    date: series ? data.rounds.at(-1)?.date : data.date,
    edition: data.edition,
  });
}
function check(entry) {
  if (!Number.isFinite(entry.score) || entry.score < 0 || entry.score > 1000)
    throw Error("The log has no score between 0 and 1000.");
  entry.score = Math.round(entry.score);
  entry.date = typeof entry.date === "string" ? entry.date : null;
  for (const key of ["role", "mode", "seed", "lang", "edition"])
    entry[key] =
      typeof entry[key] === "string" ? entry[key].slice(0, 40) : null;
  return entry;
}
// Why a run can't be compared with the published table, in plain words.
function unfair(entry) {
  const notes = [];
  if (entry.role !== fair.role)
    notes.push("played as Human, not Agent (use Copy & select Agent)");
  if (entry.mode !== fair.mode) notes.push("not the Continuous ladder");
  if (entry.lang && entry.lang !== fair.lang) notes.push("Chinese track");
  if (entry.id !== "cups" && entry.seed && entry.seed !== fair.seed)
    notes.push("another seed");
  if (!entry.complete) notes.push("stopped before the end");
  return notes;
}

// Which Opensky setup played. Only these settings are read, never keys.
const recorded = [
  "provider",
  "model",
  "speed",
  "localVoice",
  "askEarly",
  "thinkHarder",
  "queue",
  "liveVoice",
];
function setup(file) {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf8")) || {};
  } catch {}
  const out = {};
  for (const key of recorded)
    if (["string", "boolean"].includes(typeof saved[key]))
      out[key] = String(saved[key]).slice(0, 60);
  return out;
}
function settingsFile() {
  const { defaultUserData } = require("../app/bridge");
  return path.join(defaultUserData(), "preferences.json");
}
function version(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json")));
  const head = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  });
  return (
    pkg.version + (head.status === 0 ? " (" + head.stdout.trim() + ")" : "")
  );
}

// Scores on this computer, one line per saved log.
class Scores {
  constructor(file) {
    this.file = file;
    try {
      this.runs = JSON.parse(fs.readFileSync(file, "utf8")).runs || [];
    } catch {
      this.runs = [];
    }
  }
  // The same log saved twice counts once.
  add(text, extra = {}) {
    const entry = readLog(text);
    const hash = createHash("sha256").update(text).digest("hex").slice(0, 16);
    if (this.runs.some((r) => r.hash === hash)) return null;
    const run = { ...entry, hash, notes: unfair(entry), ...extra };
    this.runs.push(run);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ runs: this.runs }, null, 2));
    return run;
  }
  // The best fair run per task, for one setup.
  best() {
    const best = new Map();
    for (const run of this.runs) {
      if (run.notes.length) continue;
      const was = best.get(run.code);
      if (!was || run.score > was.score) best.set(run.code, run);
    }
    return best;
  }
}
function table(scores) {
  const best = scores.best();
  const names = Object.keys(published);
  const lines = [
    ["Task", "Opensky", ...names].join(" | "),
    ["---", "---", ...names.map(() => "---")].join(" | "),
  ];
  tasks.forEach((task, i) => {
    const mine = best.get(task.code);
    lines.push(
      [
        `${task.code} ${task.name}`,
        mine ? String(mine.score) : "-",
        ...names.map((n) => String(published[n][i])),
      ].join(" | "),
    );
  });
  const done = tasks.filter((t) => best.has(t.code));
  const average = (list) =>
    (list.reduce((a, b) => a + b, 0) / list.length).toFixed(1);
  const own = done.length
    ? average(done.map((t) => best.get(t.code).score))
    : "-";
  lines.push(
    [
      `Average (${done.length} of 13 tasks)`,
      own,
      ...names.map((n) =>
        average(
          done.length
            ? done.map((t) => published[n][tasks.indexOf(t)])
            : published[n],
        ),
      ),
    ].join(" | "),
  );
  return lines.join("\n");
}

// The task page, from 127.0.0.1 only.
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
function serve(root, port = 8765) {
  const base = path.resolve(root);
  const server = http.createServer((req, res) => {
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405).end();
      return;
    }
    let name;
    try {
      name = decodeURIComponent(new URL(req.url, "http://x").pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    let file = path.resolve(base, "." + path.posix.normalize("/" + name));
    if (file !== base && !file.startsWith(base + path.sep)) {
      res.writeHead(404).end();
      return;
    }
    try {
      if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
      const body = fs.readFileSync(file);
      res.writeHead(200, {
        "Content-Type":
          types[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

// New logs in the folder the browser saves to. Older files are left alone.
function watch(folder, since, found) {
  const seen = new Set();
  const look = () => {
    let names = [];
    try {
      names = fs.readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      if (!/^SkyDive-Arena-.*\.json$/i.test(name) || seen.has(name)) continue;
      const file = path.join(folder, name);
      try {
        if (fs.statSync(file).mtimeMs < since) continue;
        seen.add(name);
        found(file);
      } catch {}
    }
  };
  look();
  return setInterval(look, 1500);
}

// The tasks at the fixed commit, fetched once with git.
function fetchTasks(folder, run = spawnSync) {
  const git = (args, cwd) =>
    run("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
  const at = () => git(["rev-parse", "HEAD"], folder).stdout?.trim();
  const page = path.join(folder, "skydive-arena", "index.html");
  if (fs.existsSync(page) && at() === source.commit) return;
  if (!fs.existsSync(path.join(folder, ".git"))) {
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    const clone = git(
      ["clone", "--no-checkout", "--filter=blob:none", source.repo, folder],
      path.dirname(folder),
    );
    if (clone.status !== 0)
      throw Error("Couldn’t download the tasks. Is git installed and online?");
  }
  git(["sparse-checkout", "set", "skydive-arena"], folder);
  const checkout = git(["checkout", "--detach", source.commit], folder);
  if (checkout.status !== 0 || at() !== source.commit)
    throw Error("Couldn’t get the tasks at the fixed commit.");
}

function openBrowser(url) {
  const [program, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(program, args, { stdio: "ignore", detached: true }).unref();
}

const steps = (url) => `
Skydive-Arena is at ${url}

For each task:
  1. Turn sound on in the page (Muted, top right).
  2. Click a task, then Skydive prompt, then Copy & select Agent.
  3. Paste the prompt into Opensky's bar and press Enter. Don't touch the
     mouse or keyboard while it plays; that stops Opensky.
  4. At the results, click Save log. The score is recorded here.

Keep Continuous (the ladder), English and the default seed so the scores
compare with the published ones. Press Ctrl+C to stop.
`;

async function main(argv = process.argv.slice(2)) {
  const root = path.join(__dirname, "..");
  const home = path.join(root, ".arena");
  const scores = new Scores(path.join(home, "scores.json"));
  const who = () => ({ opensky: version(root), setup: setup(settingsFile()) });
  if (argv[0] === "scores") return console.log(table(scores));
  if (argv[0] === "add") {
    for (const file of argv.slice(1)) {
      const run = scores.add(fs.readFileSync(file, "utf8"), who());
      console.log(run ? describe(run) : `${file}: already recorded.`);
    }
    return console.log("\n" + table(scores));
  }
  const folder = path.join(home, "MiniSkydive");
  console.log("Getting the tasks (once, about 60 MB)…");
  fetchTasks(folder);
  const flag = (name) =>
    argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined;
  const port = Number(flag("--port")) || 8765;
  await serve(path.join(folder, "skydive-arena"), port);
  const url = `http://127.0.0.1:${port}/?lang=en`;
  console.log(steps(url));
  // Where the browser saves Save log. --downloads names another folder.
  const downloads = flag("--downloads") || path.join(os.homedir(), "Downloads");
  watch(downloads, Date.now(), (file) => {
    try {
      const run = scores.add(fs.readFileSync(file, "utf8"), who());
      if (run) console.log(describe(run) + "\n\n" + table(scores) + "\n");
    } catch (error) {
      console.log(`${path.basename(file)}: ${error.message}`);
    }
  });
  if (!argv.includes("--no-open")) openBrowser(url);
}
function describe(run) {
  const task = tasks.find((t) => t.code === run.code);
  return (
    `${run.code} ${task.name}: ${run.score} / 1000` +
    (run.notes.length
      ? ` (not comparable: ${run.notes.join(", ")})`
      : " (comparable)")
  );
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });

module.exports = {
  source,
  tasks,
  published,
  fair,
  readLog,
  unfair,
  setup,
  Scores,
  table,
  serve,
  watch,
  fetchTasks,
  describe,
};
