const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  source,
  tasks,
  published,
  readLog,
  unfair,
  setup,
  Scores,
  table,
  serve,
  watch,
  fetchTasks,
  describe,
} = require("../scripts/arena");

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-arena-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// The two log shapes the arena saves, trimmed to what is read.
const ladder = (over = {}) =>
  JSON.stringify({
    version: "0.5",
    edition: "1",
    id: "stop",
    lang: "en",
    role: "agent",
    mode: "ladder",
    seed: "live-01",
    initialLevel: 1,
    complete: true,
    average: 812.4,
    rounds: [{ level: 1, score: 900, date: "2026-12-23T06:00:00.000Z" }],
    ...over,
  });
const cups = (over = {}) =>
  JSON.stringify({
    game: "A1-cups",
    version: "A1-cups v1.1",
    player: { type: "agent", name: "Agent" },
    mode: "ladder",
    seedBase: "official",
    score: 640,
    rounds: Array.from({ length: 10 }, () => ({ points: 64 })),
    endedAt: "2026-12-23T06:05:00.000Z",
    ...over,
  });

test("the task list and published scores match the arena's own table", () => {
  assert.equal(tasks.length, 13);
  assert.deepEqual(
    tasks.map((t) => t.code),
    [
      "A1",
      "A2",
      "B1",
      "B2",
      "B3",
      "C1",
      "C2",
      "D1",
      "D2",
      "E1",
      "E2",
      "E3",
      "E4",
    ],
  );
  const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  // The averages printed in the README.
  assert.equal(average(published.Skydive).toFixed(1), "814.7");
  assert.equal(average(published.MiniSkydive).toFixed(1), "453.0");
  assert.equal(average(published["Open-Skydive"]).toFixed(1), "226.8");
  assert.equal(average(published.Freefall).toFixed(1), "200.4");
  assert.equal(average(published["Baseline CUA"]).toFixed(1), "342.8");
  assert.match(source.commit, /^[0-9a-f]{40}$/);
});

test("a saved log is read in either format, and only a fair run compares", () => {
  const stop = readLog(ladder());
  assert.equal(stop.code, "C1");
  assert.equal(stop.score, 812);
  assert.deepEqual(unfair(stop), []);
  const single = readLog(
    JSON.stringify({
      id: "penguin",
      role: "agent",
      mode: "single",
      score: 500,
      lang: "en",
      seed: "live-01",
    }),
  );
  assert.equal(single.code, "A2");
  assert.deepEqual(unfair(single), ["not the Continuous ladder"]);
  const a1 = readLog(cups());
  assert.equal(a1.code, "A1");
  assert.equal(a1.score, 640);
  assert.deepEqual(unfair(a1), []);
  assert.deepEqual(unfair(readLog(cups({ rounds: [{}] }))), [
    "stopped before the end",
  ]);
  assert.deepEqual(
    unfair(readLog(ladder({ role: "human", lang: "zh", seed: "x" }))),
    [
      "played as Human, not Agent (use Copy & select Agent)",
      "Chinese track",
      "another seed",
    ],
  );
  for (const bad of [
    "{not json",
    "null",
    JSON.stringify({ id: "chess", score: 1 }),
    ladder({ average: 1200 }),
    ladder({ average: "lots" }),
  ])
    assert.throws(() => readLog(bad));
});

test("scores are kept on this computer, a log counts once, and the best fair run shows", (t) => {
  const dir = temp(t);
  const file = path.join(dir, "scores.json");
  const scores = new Scores(file);
  assert.ok(scores.add(ladder({ average: 500 }), { opensky: "0.9.10" }));
  assert.equal(scores.add(ladder({ average: 500 })), null);
  scores.add(ladder({ average: 700 }));
  scores.add(ladder({ average: 990, role: "human" }));
  scores.add(cups());
  const again = new Scores(file);
  assert.equal(again.runs.length, 4);
  assert.equal(again.runs[0].opensky, "0.9.10");
  const best = again.best();
  assert.equal(best.get("C1").score, 700);
  assert.equal(best.get("A1").score, 640);
  const printed = table(again);
  assert.match(printed, /C1 Not You! \| 700 \| 972 \| 680/);
  assert.match(printed, /A2 Draw a Way Home \| - \|/);
  // The average compares the same tasks only.
  assert.match(
    printed,
    /Average \(2 of 13 tasks\) \| 670\.0 \| 870\.0 \| 517\.5/,
  );
  assert.match(describe(again.runs[2]), /not comparable: played as Human/);
});

test("only an allowed list of settings is recorded, never a key", (t) => {
  const dir = temp(t);
  const file = path.join(dir, "preferences.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      provider: "chatgpt",
      model: "gpt-5.6-terra",
      localVoice: true,
      apiKey: "sk-secret",
      customKey: "secret",
      preferences: "my private notes",
    }),
  );
  assert.deepEqual(setup(file), {
    provider: "chatgpt",
    model: "gpt-5.6-terra",
    localVoice: "true",
  });
  assert.deepEqual(setup(path.join(dir, "missing.json")), {});
});

test("the task page is served from 127.0.0.1 and never outside its folder", async (t) => {
  const dir = temp(t);
  const root = path.join(dir, "skydive-arena");
  fs.mkdirSync(path.join(root, "games"), { recursive: true });
  fs.writeFileSync(path.join(root, "index.html"), "<p>arena</p>");
  fs.writeFileSync(path.join(root, "games", "a b.js"), "1");
  fs.writeFileSync(path.join(dir, "secret.txt"), "no");
  const server = await serve(root, 0);
  t.after(() => server.close());
  const { address, port } = server.address();
  assert.equal(address, "127.0.0.1");
  const get = (url, method = "GET") =>
    fetch(`http://127.0.0.1:${port}${url}`, { method });
  let res = await get("/?lang=en");
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "<p>arena</p>");
  assert.match(res.headers.get("content-type"), /text\/html/);
  res = await get("/games/a%20b.js");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /javascript/);
  for (const url of [
    "/../secret.txt",
    "/%2e%2e/secret.txt",
    "/games/..%2f..%2fsecret.txt",
    "/nothing.js",
  ])
    assert.equal((await get(url)).status, 404, url);
  assert.equal((await get("/%E0%A4%A")).status, 400);
  assert.equal((await get("/", "POST")).status, 405);
});

test("new saved logs are picked up, and old ones are left alone", async (t) => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, "SkyDive-Arena-old.json"), ladder());
  const old = Date.now() - 60000;
  fs.utimesSync(
    path.join(dir, "SkyDive-Arena-old.json"),
    old / 1000,
    old / 1000,
  );
  const found = [];
  const timer = watch(dir, Date.now() - 1000, (file) =>
    found.push(path.basename(file)),
  );
  t.after(() => clearInterval(timer));
  fs.writeFileSync(path.join(dir, "SkyDive-Arena-stop-agent.json"), ladder());
  fs.writeFileSync(path.join(dir, "notes.json"), "{}");
  await new Promise((resolve) => setTimeout(resolve, 1700));
  assert.deepEqual(found, ["SkyDive-Arena-stop-agent.json"]);
});

test("the tasks are fetched with git at the fixed commit, or not at all", (t) => {
  const dir = temp(t);
  const folder = path.join(dir, "MiniSkydive");
  const calls = [];
  let head = "";
  const run = (program, args) => {
    calls.push([program, ...args].join(" "));
    if (args[0] === "clone")
      fs.mkdirSync(path.join(folder, ".git"), { recursive: true });
    if (args[0] === "checkout") {
      head = args[2];
      fs.mkdirSync(path.join(folder, "skydive-arena"), { recursive: true });
      fs.writeFileSync(path.join(folder, "skydive-arena", "index.html"), "");
    }
    if (args[0] === "rev-parse") return { status: 0, stdout: head + "\n" };
    return { status: 0, stdout: "" };
  };
  fetchTasks(folder, run);
  assert.match(
    calls[0],
    /^git clone --no-checkout --filter=blob:none https:\/\/github\.com\/MiG-NJU\/MiniSkydive\.git /,
  );
  assert.ok(calls.includes("git sparse-checkout set skydive-arena"));
  assert.ok(calls.includes(`git checkout --detach ${source.commit}`));
  // Already there: nothing more is downloaded.
  calls.length = 0;
  fetchTasks(folder, run);
  assert.deepEqual(calls, ["git rev-parse HEAD"]);
  // A different commit is refused.
  head = "";
  const wrong = (program, args) =>
    args[0] === "rev-parse" ? { status: 0, stdout: "abc\n" } : { status: 0 };
  assert.throws(() => fetchTasks(folder, wrong), /fixed commit/);
});
