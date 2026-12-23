const test = require("node:test");
const assert = require("node:assert/strict");
const { main } = require("../scripts/voice-bench");

test("the voice benchmark hears every request whole and ignores noise", async () => {
  const s = await main(() => {});
  assert.deepEqual(s.missedOrSplit, []);
  assert.deepEqual(s.cutOff, []);
  assert.deepEqual(s.falseStarts, []);
  assert.equal(s.heardCorrectly, s.cases);
  // A whole local command ends well before the usual pause.
  assert.ok(s.medianEndMs["heard by the AI"] < 1500);
  assert.ok(s.medianEndMs["on this computer"] < 1000);
});
