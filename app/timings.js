const fs = require("node:fs");
const path = require("node:path");

// A local speed log, for measuring Opensky on a real computer.
//
// Off unless OPENSKY_TIMINGS=1 is set when Opensky starts. Each finished
// request adds one line to timings.jsonl in Opensky's own folder: when it
// started, how it ended, how long until the first input and until the end,
// how many pictures went to the AI and how many batches of actions ran. It
// never records what you said or typed, the AI's reply, a picture or a name
// on the screen.

const ends = new Set([
  "done",
  "reply",
  "paused",
  "missed",
  "notice",
  "note",
  "stopped",
]);
// Marks on the screen don't count as input.
const marks = new Set([...require("./drawing").drawingActions, "wait"]);

class Timings {
  constructor({ enabled = false, write, now = () => performance.now() } = {}) {
    this.enabled = enabled === true && typeof write === "function";
    this.write = write;
    this.now = now;
    this.current = null;
  }
  // Called with each status the AI client reports, such as “Listening…” or
  // “Thinking…”. Listening alone doesn't start the clock, because people
  // talk for a while. The first status after it is when Opensky took the
  // request.
  status(text, info = {}) {
    if (!this.enabled || typeof text !== "string") return;
    if (text === "Listening…") {
      this.current = null;
      this.voice = true;
      return;
    }
    this.begin(info);
  }
  begin(info = {}) {
    if (!this.enabled || this.current) return;
    this.current = {
      start: this.now(),
      voice: this.voice === true,
      provider: typeof info.provider === "string" ? info.provider : "",
      pictures: 0,
      batches: 0,
      steps: 0,
      firstInput: null,
    };
    this.voice = false;
  }
  picture() {
    if (this.current) this.current.pictures++;
  }
  act(steps) {
    const current = this.current;
    if (!current || !Array.isArray(steps)) return;
    current.batches++;
    current.steps += steps.length;
    if (
      current.firstInput === null &&
      steps.some((s) => s && !marks.has(s.action))
    )
      current.firstInput = Math.round(this.now() - current.start);
  }
  end(kind) {
    const current = this.current;
    this.current = null;
    this.voice = false;
    if (!this.enabled || !current) return null;
    const entry = {
      at: new Date().toISOString(),
      end: ends.has(kind) ? kind : "other",
      voice: current.voice,
      provider: current.provider,
      firstInputMs: current.firstInput,
      totalMs: Math.round(this.now() - current.start),
      pictures: current.pictures,
      batches: current.batches,
      steps: current.steps,
    };
    try {
      this.write(JSON.stringify(entry) + "\n");
    } catch {}
    return entry;
  }
}

function timingsFile(directory) {
  return path.join(directory, "timings.jsonl");
}

function fileTimings(directory, env = process.env) {
  const file = timingsFile(directory);
  return new Timings({
    enabled: env.OPENSKY_TIMINGS === "1",
    write: (line) => fs.appendFileSync(file, line, { mode: 0o600 }),
  });
}

const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

// Medians by AI and by voice or typing, from the lines of timings.jsonl.
function summarize(text) {
  const groups = new Map();
  for (const line of String(text).split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const key =
      (entry.provider || "unknown") + (entry.voice ? " voice" : " typed");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return [...groups].map(([group, entries]) => ({
    group,
    requests: entries.length,
    acted: entries.filter((e) => Number.isFinite(e.firstInputMs)).length,
    firstInputMs: median(entries.map((e) => e.firstInputMs)),
    totalMs: median(entries.map((e) => e.totalMs)),
    pictures: median(entries.map((e) => e.pictures)),
  }));
}

module.exports = { Timings, fileTimings, summarize, timingsFile };
