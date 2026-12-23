const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Unfinished, carryOnRequest, freshFor } = require("../app/resume");
const { pointsAt, spot, under, cursorNote } = require("../app/cursor-note");

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "resume-"));

test("unfinished work is kept until it ends, and only if it's recent", () => {
  let now = 1000;
  const kept = new Unfinished(folder(), () => now);
  assert.equal(kept.read(), null);
  kept.save("Make the March report", [
    { text: "Open Excel", done: true },
    { text: "Total March", done: false },
  ]);
  assert.deepEqual(kept.read(), {
    text: "Make the March report",
    plan: [
      { text: "Open Excel", done: true },
      { text: "Total March", done: false },
    ],
    at: 1000,
  });
  kept.clear();
  assert.equal(kept.read(), null);
  kept.save("Make the March report");
  now += freshFor + 1;
  assert.equal(kept.read(), null);
  assert(!fs.existsSync(kept.file));
});

test("words that look like a secret are never kept", () => {
  const kept = new Unfinished(folder());
  kept.save("Type my password hunter2 into the bank site");
  assert.equal(kept.read(), null);
  kept.save("Pay with card 4111 1111 1111 1111");
  assert.equal(kept.read(), null);
  kept.save("Fill the form", [{ text: "Enter the OTP code", done: false }]);
  assert.deepEqual(kept.read().plan, []);
});

test("carrying on after a restart asks the AI to look first", () => {
  const text = carryOnRequest({
    text: "Make the March report",
    plan: [{ text: "Open Excel", done: true }],
  });
  assert.match(text, /look at the screen first/);
  assert.match(text, /Open Excel/);
  assert(text.endsWith(": Make the March report"));
});

test("words that point at something are heard in several languages", () => {
  for (const said of [
    "what's this?",
    "click here",
    "what is under my mouse",
    "yeh kya hai",
    "ise band karo",
    "यह क्या है",
    "یہ کیا ہے",
    "ఇది ఏమిటి",
    "idi enti",
  ])
    assert(pointsAt(said), said);
  for (const said of ["open thistle", "open Excel", "where is the report", ""])
    assert(!pointsAt(said), said);
});

test("the pointer's spot is on the picture's grid, with the control under it", () => {
  const bounds = { x: 1920, y: 0, width: 1920, height: 1080 };
  assert.deepEqual(spot({ x: 2880, y: 540 }, bounds), { x: 500, y: 500 });
  assert.equal(spot({ x: 100, y: 540 }, bounds), null);
  assert.equal(spot(null, bounds), null);
  const items = [
    { name: "Toolbar", role: "button", left: 0, top: 0, w: 1000, h: 100 },
    { name: "Save", role: "button", left: 480, top: 480, w: 40, h: 40 },
  ];
  assert.deepEqual(under({ x: 500, y: 500 }, items), {
    name: "Save",
    role: "button",
  });
  assert.equal(under({ x: 10, y: 900 }, items), null);
  assert.equal(
    cursorNote({ x: 500, y: 500 }, { name: "Save", role: "button" }),
    "The person's own mouse pointer is at x=500, y=500 on this picture. It is over “Save” (button). Words like “this” or “here” mean that spot unless they say otherwise.",
  );
  assert.equal(cursorNote(null), "");
});
