const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Timings, fileTimings, summarize } = require("../app/timings");

function clocked() {
  let t = 0;
  const lines = [];
  const timings = new Timings({
    enabled: true,
    write: (line) => lines.push(JSON.parse(line)),
    now: () => t,
  });
  return { timings, lines, tick: (ms) => (t += ms) };
}

test("a spoken request is timed from when Opensky took it, not from when you started talking", () => {
  const { timings, lines, tick } = clocked();
  timings.status("Listening…", { provider: "chatgpt" });
  tick(4000);
  timings.status("Transcribing locally…", { provider: "chatgpt" });
  tick(300);
  timings.status("Looking…", { provider: "chatgpt" });
  timings.picture();
  tick(2500);
  timings.act([{ action: "label", x: 1, y: 1, text: "here" }]);
  tick(200);
  timings.act([{ action: "click", x: 10, y: 10 }]);
  tick(1500);
  timings.picture();
  timings.act([{ action: "type", text: "secret words" }]);
  tick(500);
  timings.end("done");
  assert.equal(lines.length, 1);
  const [entry] = lines;
  assert.equal(entry.voice, true);
  assert.equal(entry.provider, "chatgpt");
  assert.equal(entry.firstInputMs, 3000);
  assert.equal(entry.totalMs, 5000);
  assert.equal(entry.pictures, 2);
  assert.equal(entry.batches, 3);
  assert.equal(entry.steps, 3);
  assert.equal(entry.end, "done");
  // Nothing typed, said or seen is kept.
  assert.ok(!JSON.stringify(entry).includes("secret"));
  assert.ok(!JSON.stringify(entry).includes("here"));
});

test("a typed request and an answer without input are logged too", () => {
  const { timings, lines, tick } = clocked();
  timings.status("Thinking…", { provider: "gemini" });
  timings.status("Thinking…", { provider: "gemini" });
  tick(1200);
  timings.end("reply");
  assert.deepEqual(
    {
      voice: lines[0].voice,
      first: lines[0].firstInputMs,
      total: lines[0].totalMs,
    },
    { voice: false, first: null, total: 1200 },
  );
  // A second end for the same request adds nothing.
  timings.end("paused");
  assert.equal(lines.length, 1);
});

test("the log stays off unless OPENSKY_TIMINGS=1", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-timings-"));
  try {
    for (const env of [
      {},
      { OPENSKY_TIMINGS: "0" },
      { OPENSKY_TIMINGS: "yes" },
    ]) {
      const timings = fileTimings(folder, env);
      timings.status("Thinking…");
      timings.end("done");
    }
    assert.ok(!fs.existsSync(path.join(folder, "timings.jsonl")));
    const timings = fileTimings(folder, { OPENSKY_TIMINGS: "1" });
    timings.status("Thinking…", { provider: "here" });
    timings.end("done");
    const text = fs.readFileSync(path.join(folder, "timings.jsonl"), "utf8");
    assert.equal(text.trim().split("\n").length, 1);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a disabled log ignores everything and a failed write doesn't throw", () => {
  const off = new Timings();
  off.status("Thinking…");
  off.act([{ action: "click", x: 1, y: 1 }]);
  assert.equal(off.end("done"), null);
  const broken = new Timings({
    enabled: true,
    write: () => {
      throw Error("disk full");
    },
  });
  broken.status("Thinking…");
  assert.ok(broken.end("done"));
});

test("the summary gives medians by AI and by voice or typing", () => {
  const line = (o) => JSON.stringify(o);
  const rows = summarize(
    [
      line({
        provider: "chatgpt",
        voice: true,
        firstInputMs: 3000,
        totalMs: 5000,
        pictures: 2,
      }),
      line({
        provider: "chatgpt",
        voice: true,
        firstInputMs: 4000,
        totalMs: 7000,
        pictures: 3,
      }),
      line({
        provider: "chatgpt",
        voice: true,
        firstInputMs: null,
        totalMs: 2000,
        pictures: 1,
      }),
      line({
        provider: "gemini",
        voice: false,
        firstInputMs: 900,
        totalMs: 1000,
        pictures: 1,
      }),
      "not json",
      "",
    ].join("\n"),
  );
  assert.deepEqual(rows, [
    {
      group: "chatgpt voice",
      requests: 3,
      acted: 2,
      firstInputMs: 3500,
      totalMs: 5000,
      pictures: 2,
    },
    {
      group: "gemini typed",
      requests: 1,
      acted: 1,
      firstInputMs: 900,
      totalMs: 1000,
      pictures: 1,
    },
  ]);
});
