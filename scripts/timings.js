// Print the medians from Opensky's local speed log.
//   npm run timings -- [path to timings.jsonl]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { summarize } = require("../app/timings");

function defaultFile() {
  const home = os.homedir();
  const folder =
    process.platform === "win32"
      ? path.join(
          process.env.APPDATA || path.join(home, "AppData", "Roaming"),
          "Opensky",
        )
      : process.platform === "darwin"
        ? path.join(home, "Library", "Application Support", "Opensky")
        : path.join(
            process.env.XDG_CONFIG_HOME || path.join(home, ".config"),
            "Opensky",
          );
  return path.join(folder, "timings.jsonl");
}

const file = process.argv[2] || defaultFile();
let text;
try {
  text = fs.readFileSync(file, "utf8");
} catch {
  console.error(
    `No speed log at ${file}. Start Opensky with OPENSKY_TIMINGS=1 first.`,
  );
  process.exit(1);
}
const rows = summarize(text);
if (!rows.length) {
  console.log("The speed log is empty.");
  process.exit(0);
}
const seconds = (ms) => (ms == null ? "-" : (ms / 1000).toFixed(2) + " s");
for (const row of rows)
  console.log(
    `${row.group}: ${row.requests} requests, ${row.acted} acted. ` +
      `First input ${seconds(row.firstInputMs)}, finished ${seconds(row.totalMs)}, ` +
      `${row.pictures ?? "-"} pictures to the AI (medians).`,
  );
