const { test } = require("node:test");
const assert = require("node:assert/strict");
const { screenNamed, onlySwitch } = require("../app/screen-names");

const display = (id, x, y, extra = {}) => ({
  id,
  bounds: { x, y, width: 1920, height: 1080 },
  ...extra,
});
const laptop = display(1, 0, 0, {
  internal: true,
  label: "Built-in Retina Display",
});
const dell = display(2, 1920, 0, { internal: false, label: "DELL U2723QE" });
const lg = display(3, -1920, 0, { internal: false, label: "LG HDR 4K" });
const pick = (text, displays = [laptop, dell], current = 1) =>
  screenNamed(text, displays, 1, current);

test("a request names a screen by side, number, kind or the system's name for it", () => {
  assert.equal(pick("open Gmail on my right screen").id, 2);
  assert.equal(pick("open Gmail on my left monitor").id, 1);
  assert.equal(pick("click OK on screen 2").id, 2);
  assert.equal(pick("use the second display").id, 2);
  assert.equal(pick("on the main screen, open Notes").id, 1);
  assert.equal(pick("on the laptop screen").id, 1);
  assert.equal(pick("on the external monitor").id, 2);
  assert.equal(pick("move it to the other screen").id, 2);
  assert.equal(pick("on the Dell monitor").id, 2);
  assert.equal(pick("on the middle screen", [laptop, dell, lg]).id, 1);
  assert.equal(pick("on the left screen", [laptop, dell, lg]).id, 3);
});

test("words that fit no screen, or more than one, never guess", () => {
  for (const text of [
    "share my screen",
    "take a screenshot",
    "what's on screen",
  ])
    assert.equal(pick(text), null, text);
  assert.equal(screenNamed("on my right screen", [laptop], 1, 1), null);
  assert.ok(pick("on the top screen").unclear, "two side by side");
  assert.ok(pick("on screen 4").unclear);
  assert.ok(pick("on the middle screen").unclear, "only two");
  assert.ok(pick("on the second screen", [laptop, dell, lg]).unclear);
  assert.ok(pick("on the external screen", [laptop, dell, lg]).unclear);
});

test("only a bare switch keeps working there; anything more is one request", () => {
  const ask = (text) => onlySwitch(text, pick(text).phrase);
  assert.equal(ask("Switch to my left screen"), true);
  assert.equal(ask("work on screen 2 from now on, please"), true);
  assert.equal(ask("open Gmail on my right screen"), false);
  assert.equal(ask("on the Dell monitor click Save"), false);
});
