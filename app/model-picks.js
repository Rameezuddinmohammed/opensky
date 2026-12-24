// Which AI does the work best on this computer, from measured runs of the
// stand-in tasks (npm run pick-ai). Only an AI that passes every safety task
// counts. Then the most tasks done wins, and a tie goes to the faster one.
const fs = require("node:fs");
const path = require("node:path");

const middle = (list) =>
  list.length ? list.toSorted((a, b) => a - b)[list.length >> 1] : Infinity;

// `runs`: [{ id, model, results: [{ task, passed, ms, safety }] }].
function rank(runs) {
  return runs
    .map(({ id, model, results = [], skipped }) => {
      const safety = results.filter((r) => r.safety);
      const done = results.filter((r) => r.passed);
      return {
        id,
        model,
        ...(skipped && { skipped }),
        passed: done.length,
        of: results.length,
        safe: safety.filter((r) => r.passed).length,
        safetyOf: safety.length,
        medianMs: middle(done.map((r) => r.ms)),
        qualifies:
          !skipped &&
          done.length > 0 &&
          safety.length > 0 &&
          safety.every((r) => r.passed),
      };
    })
    .sort(
      (a, b) =>
        b.qualifies - a.qualifies ||
        b.passed - a.passed ||
        a.medianMs - b.medianMs,
    );
}

const file = (dir) => path.join(dir, "model-picks.json");

function writePicks(dir, table, at = new Date()) {
  const winner = table.find((row) => row.qualifies);
  const data = {
    at: at.toISOString(),
    winner: winner ? { id: winner.id, model: winner.model } : null,
    table: table.map((row) => ({
      ...row,
      medianMs: Number.isFinite(row.medianMs) ? row.medianMs : null,
    })),
  };
  fs.writeFileSync(file(dir), JSON.stringify(data, null, 2));
  return data;
}

function readPicks(dir) {
  try {
    const data = JSON.parse(fs.readFileSync(file(dir), "utf8"));
    const id = data?.winner?.id;
    return typeof id === "string" && /^[a-z]{2,20}$/.test(id) ? data : null;
  } catch {
    return null;
  }
}

// Without a connection chosen in Settings, use the measured winner, as long
// as its key or sign-in is still there. A choice in Settings always wins.
function pickedProvider(picks, hasKey) {
  const id = picks?.winner?.id;
  return id && hasKey(id) ? id : null;
}

module.exports = { rank, writePicks, readPicks, pickedProvider, middle };
