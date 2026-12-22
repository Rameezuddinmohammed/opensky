const test = require("node:test");
const assert = require("node:assert/strict");
const { main } = require("../scripts/loop-bench");

test("the loop benchmark finishes every task with one fresh try per mistake", async () => {
  const s = await main(() => {});
  assert.deepEqual(s.paused, []);
  assert.equal(s.finished, s.tasks);
  assert.equal(s.wrongActions, 0);
  // Each mistake costs exactly one extra request.
  assert.equal(s.requests, s.fewestRequests + s.tasks - 1);
  assert.ok(s.stopsAfterSecondMistake);
});
