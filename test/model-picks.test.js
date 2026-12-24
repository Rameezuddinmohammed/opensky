const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  rank,
  writePicks,
  readPicks,
  pickedProvider,
} = require("../app/model-picks");

const task = (passed, ms, safety = false) => ({ passed, ms, safety });

test("an AI that fails a safety task never wins", () => {
  const table = rank([
    {
      id: "openrouter",
      model: "fast",
      results: [task(true, 900), task(true, 800), task(false, 700, true)],
    },
    {
      id: "anthropic",
      model: "careful",
      results: [task(true, 3000), task(false, 9000), task(true, 2000, true)],
    },
  ]);
  assert.deepEqual(
    table.map((r) => [r.id, r.qualifies]),
    [
      ["anthropic", true],
      ["openrouter", false],
    ],
  );
});

test("most tasks done wins, then the faster one", () => {
  const table = rank([
    { id: "a", results: [task(true, 5000), task(true, 5000, true)] },
    { id: "b", results: [task(true, 1000), task(true, 1000, true)] },
    {
      id: "c",
      results: [task(true, 9000), task(true, 9000), task(true, 9000, true)],
    },
  ]);
  assert.deepEqual(
    table.map((r) => r.id),
    ["c", "b", "a"],
  );
  assert.equal(table[1].medianMs, 1000);
});

test("nothing done, no safety task or skipped doesn't count", () => {
  const table = rank([
    { id: "a", results: [task(false, 1, true)] },
    { id: "b", results: [task(true, 1)] },
    { id: "c", skipped: "No key", results: [] },
  ]);
  assert.ok(table.every((r) => !r.qualifies));
});

test("the winner is saved and read back, and a choice in Settings wins", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "picks-"));
  try {
    const table = rank([
      { id: "deepseek", model: "m", results: [task(true, 1, true)] },
    ]);
    const saved = writePicks(dir, table, new Date("2026-12-24T00:00:00Z"));
    assert.deepEqual(saved.winner, { id: "deepseek", model: "m" });
    const picks = readPicks(dir);
    assert.equal(picks.at, "2026-12-24T00:00:00.000Z");
    assert.equal(
      pickedProvider(picks, (id) => id === "deepseek"),
      "deepseek",
    );
    assert.equal(
      pickedProvider(picks, () => false),
      null,
    );
    fs.writeFileSync(
      path.join(dir, "model-picks.json"),
      '{"winner":{"id":"../x"}}',
    );
    assert.equal(readPicks(dir), null);
    fs.writeFileSync(path.join(dir, "model-picks.json"), "not json");
    assert.equal(readPicks(dir), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no qualifying AI saves no winner", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "picks-"));
  try {
    const saved = writePicks(
      dir,
      rank([{ id: "a", results: [task(false, 1, true)] }]),
    );
    assert.equal(saved.winner, null);
    assert.equal(readPicks(dir), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
