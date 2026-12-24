const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("../app/commands");
const { wantsClearDrawing } = require("../app/drawing");

const step = (s) => ({ effect: "none", ...s });

test("arrows can point any way, circles need an area, and only drawings can stay", () => {
  assert.doesNotThrow(() =>
    validate([
      step({ action: "arrow", x: 600, y: 600, w: -200, h: -150, keep: true }),
      step({ action: "circle", x: 100, y: 100, w: 80, h: 40, keep: true }),
      step({ action: "label", x: 500, y: 500, text: "Total", keep: true }),
      step({ action: "box", x: 10, y: 10, w: 20, h: 20 }),
    ]),
  );
  for (const bad of [
    { action: "arrow", x: 100, y: 100, w: -200, h: 10 },
    { action: "arrow", x: 100, y: 100, w: 0, h: 1 },
    { action: "circle", x: 100, y: 100, w: -10, h: 10 },
    { action: "box", x: 100, y: 100, w: -10, h: 10 },
    { action: "click", x: 100, y: 100, keep: true },
    { action: "box", x: 1, y: 1, w: 5, h: 5, keep: "yes" },
  ])
    assert.throws(() => validate([step(bad)]), JSON.stringify(bad));
});

test("only a short ask clears the drawing", () => {
  for (const ask of [
    "Clear the drawing",
    "erase the arrows.",
    "remove all the notes from the screen",
  ])
    assert.ok(wantsClearDrawing(ask), ask);
  for (const other of [
    "clear my inbox",
    "draw an arrow to Save",
    "remove the notes in this doc",
  ])
    assert.equal(wantsClearDrawing(other), false, other);
});
