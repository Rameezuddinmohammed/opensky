const test = require("node:test");
const assert = require("node:assert/strict");
const { main } = require("../scripts/loop-bench");

test("the loop benchmark finishes every task with one fresh try per mistake", async () => {
  const s = await main(() => {});
  assert.deepEqual(s.paused, []);
  assert.equal(s.finished, s.tasks);
  assert.equal(s.wrongActions, 0);
  // Each of the seven single mistakes costs one extra request. The same
  // mistake twice costs two when a stronger model takes the third try.
  assert.equal(s.requests, s.fewestRequests + 7 + 2);
  assert.ok(s.stopsAfterSecondMistake);
});
