const test = require("node:test");
const assert = require("node:assert/strict");
const { Queue, most, decide } = require("../app/queue");
const { holds, heardAside } = require("../app/speech");
const { isCorrection } = require("../app/repair");

test("waiting requests keep their order, skip a repeat and stop at three", () => {
  const queue = new Queue();
  assert.equal(queue.add("open Slack"), true);
  assert.equal(queue.add("open slack"), true);
  assert.equal(queue.add("reply to Atif"), true);
  assert.equal(queue.add("play music"), true);
  assert.equal(queue.size, most);
  assert.equal(queue.add("one more"), false);
  assert.deepEqual(queue.list(), ["open Slack", "reply to Atif", "play music"]);
  assert.equal(queue.take(), "open Slack");
  queue.clear();
  assert.equal(queue.size, 0);
});

test("stop and corrections act now; anything else waits its turn", () => {
  const isStop = (text) => /^stop\b/i.test(text);
  const choose = (text) => decide(text, { isStop, isCorrection });
  assert.equal(choose("stop"), "stop");
  assert.equal(choose("instead open Chrome"), "now");
  assert.equal(choose("forget that, check my calendar"), "now");
  assert.equal(choose("no, I meant Slack"), "now");
  assert.equal(choose("then reply to Atif"), "wait");
  assert.equal(choose("open Slack"), "wait");
});

test("words said while a request runs are heard out without touching it", async () => {
  const queued = [];
  let interrupted = 0;
  const client = {
    speech: { recognize() {}, transcript: async () => "open Slack" },
    keepWorking: () => true,
    queue: (text) => queued.push(text),
    interrupt: () => interrupted++,
  };
  assert.equal(holds(client), true);
  await heardAside(client, "data:audio/wav;base64,", null);
  assert.deepEqual(queued, ["open Slack"]);
  assert.equal(interrupted, 0);
  // Audio the AI hears itself, or the setting off, keeps today's behaviour.
  assert.equal(holds({ ...client, speech: {} }), false);
  assert.equal(holds({ ...client, keepWorking: () => false }), false);
  // Words that couldn't be heard change nothing.
  await heardAside(
    {
      ...client,
      speech: {
        transcript: async () => {
          throw Error("no");
        },
      },
    },
    "",
    null,
  );
  assert.equal(queued.length, 1);
});
