const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { micTrouble } = require("../app/mic-trouble");

const named = (name, message = "Requested device not found") =>
  Object.assign(Error(message), { name });

test("a missing microphone is said plainly, not in Chromium's words", () => {
  for (const name of ["NotFoundError", "OverconstrainedError"])
    assert.match(micTrouble(named(name)), /^No microphone found\./);
  for (const name of ["NotAllowedError", "NotReadableError", "SecurityError"])
    assert.match(micTrouble(named(name)), /Opensky may use it/);
  assert.equal(micTrouble(Error("Something else")), "Something else");
});

test("the bar opens its microphone through micTrouble", () => {
  const bar = readFileSync(join(__dirname, "../app/bar.js"), "utf8");
  assert.match(
    bar,
    /getUserMedia\(\{\s*audio: \{\s*channelCount: 1,[\s\S]{0,160}\.catch\(\(cause\) => \{\s*throw Error\(micTrouble\(cause\), \{ cause \}\);/,
  );
  const html = readFileSync(join(__dirname, "../app/bar.html"), "utf8");
  assert.ok(html.indexOf("mic-trouble.js") < html.indexOf("bar.js"));
});
