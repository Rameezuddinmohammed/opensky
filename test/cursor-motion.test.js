const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  cursorSpeeds,
  glideTime,
  minimumJerk,
  glidePoint,
  cursorSpeed,
} = require("../app/cursor-motion");

test("longer moves take longer, and each speed keeps its order and its cap", () => {
  for (const speed of Object.keys(cursorSpeeds)) {
    let last = 0;
    for (const d of [0, 20, 100, 400, 1200, 4000]) {
      const ms = glideTime(d, speed);
      assert.ok(ms >= last, `${speed} ${d}`);
      assert.ok(ms <= cursorSpeeds[speed].most);
      last = ms;
    }
  }
  for (const d of [50, 600, 2000])
    assert.ok(
      glideTime(d, "slow") > glideTime(d, "balanced") &&
        glideTime(d, "balanced") > glideTime(d, "fast"),
    );
  assert.equal(glideTime(500, "nonsense"), glideTime(500, "balanced"));
});

test("the glide starts and ends at rest and lands exactly on the target", () => {
  assert.equal(minimumJerk(0), 0);
  assert.equal(minimumJerk(1), 1);
  assert.equal(minimumJerk(0.5), 0.5);
  const tiny = 1e-3;
  assert.ok(minimumJerk(tiny) < 1e-7, "no jump at the start");
  assert.ok(1 - minimumJerk(1 - tiny) < 1e-7, "no jump at the end");
  const from = { x: 100, y: 500 };
  const to = { x: 900, y: 520 };
  assert.deepEqual(glidePoint(from, to, 0), from);
  const end = glidePoint(from, to, 1);
  assert.ok(Math.abs(end.x - to.x) < 1e-9 && Math.abs(end.y - to.y) < 1e-9);
  const middle = glidePoint(from, to, 0.5);
  assert.ok(middle.y < 510, "a slight upward arc");
  assert.ok(510 - middle.y <= 60);
});

test("the older Slower mouse switch still means slow", () => {
  assert.equal(cursorSpeed({}), "balanced");
  assert.equal(cursorSpeed({ slow: true }), "slow");
  assert.equal(cursorSpeed({ slow: true, cursorSpeed: "fast" }), "fast");
  assert.equal(cursorSpeed({ cursorSpeed: "warp" }), "balanced");
});
