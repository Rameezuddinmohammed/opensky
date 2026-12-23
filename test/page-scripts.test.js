const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// The scripts of one page share one scope. A name declared twice stops the
// later script from loading at all, which no test of a single file sees: the
// bar then never gets its settings.
const app = path.join(__dirname, "..", "app");
const declared =
  /^(?:async\s+)?(?:let|const|var|class|function\*?)\s+([A-Za-z_$][\w$]*)/;

function topLevelNames(file) {
  const names = [];
  for (const line of fs
    .readFileSync(path.join(app, file), "utf8")
    .split("\n")) {
    const match = line.match(declared);
    if (match) names.push(match[1]);
    // `let a, b,` on several lines: the names that follow at two spaces.
    const multi = line.match(/^let\s+([\w$]+),\s*$/);
    if (multi) names.push(multi[1]);
  }
  return names;
}

for (const page of fs.readdirSync(app).filter((f) => f.endsWith(".html"))) {
  test(`the scripts on ${page} don't declare a name twice`, () => {
    const html = fs.readFileSync(path.join(app, page), "utf8");
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)]
      .map((m) => m[1])
      .filter(
        (src) => !/^[a-z]+:/.test(src) && fs.existsSync(path.join(app, src)),
      );
    const seen = new Map();
    const twice = [];
    for (const src of scripts)
      for (const name of new Set(topLevelNames(src))) {
        if (seen.has(name)) twice.push(`${name}: ${seen.get(name)} and ${src}`);
        else seen.set(name, src);
      }
    assert.deepEqual(twice, []);
  });
}
