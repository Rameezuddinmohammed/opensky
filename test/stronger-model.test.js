const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");
const { Anthropic } = require("../app/anthropic");
const { strongerModel } = require("../app/ai");
const { setOption } = require("../app/options");

// When their model can't get a step right twice, a stronger model they chose
// gets one try on the same screen. Nothing from a rejected reply runs, and
// the next round goes back to their model.
const step = { action: "scroll", effect: "none", dy: 90 };
let ids = 0;
const call = (args) => ({
  id: `call-${++ids}`,
  type: "function",
  function: { name: "desktop", arguments: args },
});
const good = () => ({ tool_calls: [call(JSON.stringify({ steps: [step] }))] });
const bad = () => ({
  tool_calls: [call(JSON.stringify({ steps: Array(9).fill(step) }))],
});
function run(replies, stronger, Client = CustomGateway) {
  const bodies = [];
  const actions = [];
  const answers = [];
  const errors = [];
  let frames = 0;
  const client = new Client(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "small/model",
      stronger,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==" + "A".repeat(++frames),
      act: async (steps) => {
        actions.push(steps);
        return "Scrolled";
      },
      done: (text) => answers.push(text),
      error: (text) => errors.push(text),
    },
    async (_, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      const next = replies[bodies.length - 1]?.() ?? { content: "Done" };
      if (Client === Anthropic)
        return Response.json({
          id: "m" + bodies.length,
          role: "assistant",
          stop_reason: next.tool_calls ? "tool_use" : "end_turn",
          content: next.tool_calls
            ? next.tool_calls.map((c) => ({
                type: "tool_use",
                id: c.id,
                name: c.function.name,
                input: (() => {
                  try {
                    return JSON.parse(c.function.arguments);
                  } catch {
                    return {};
                  }
                })(),
              }))
            : [{ type: "text", text: next.content }],
        });
      return Response.json({
        choices: [
          {
            finish_reason: next.tool_calls ? "tool_calls" : "stop",
            message: { role: "assistant", ...next },
          },
        ],
      });
    },
  );
  return client
    .ask("Scroll down")
    .then(() => ({ bodies, actions, answers, errors, frames }));
}

test("a stronger model gets one try after the second mistake", async () => {
  const { bodies, actions, answers, errors, frames } = await run(
    [bad, bad, good],
    "big/model",
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(answers, ["Done"]);
  assert.deepEqual(
    bodies.map((b) => b.model),
    ["small/model", "small/model", "big/model", "small/model"],
  );
  assert.deepEqual(actions, [[step]], "only the stronger model's step runs");
  // The same screen for all three tries, then a new one after acting.
  assert.equal(frames, 2);
  const hints = bodies[2].messages
    .at(-1)
    .content.filter((c) => c.text?.startsWith("Nothing ran"));
  assert.equal(hints.length, 1, "one hint, not a pile of them");
});

test("if the stronger model gets it wrong too, nothing runs", async () => {
  const { bodies, actions, answers, errors } = await run(
    [bad, bad, bad],
    "big/model",
  );
  assert.equal(bodies.length, 3);
  assert.deepEqual(actions, []);
  assert.deepEqual(answers, []);
  assert.equal(errors.length, 1);
});

test("without a stronger model the second mistake pauses as before", async () => {
  const { bodies, actions, errors } = await run([bad, bad, good], null);
  assert.equal(bodies.length, 2);
  assert.deepEqual(actions, []);
  assert.equal(errors.length, 1);
  assert.ok(bodies.every((b) => b.model === "small/model"));
});

test("the same model named as stronger adds no try", async () => {
  const { bodies } = await run([bad, bad, good], "small/model");
  assert.equal(bodies.length, 2);
});

test("one mistake never reaches the stronger model", async () => {
  const { bodies, answers } = await run([bad, good], "big/model");
  assert.deepEqual(answers, ["Done"]);
  assert.ok(bodies.every((b) => b.model === "small/model"));
});

test("Anthropic's format sends the stronger model too", async () => {
  const { bodies, answers } = await run(
    [bad, bad, good],
    "big/model",
    Anthropic,
  );
  assert.deepEqual(answers, ["Done"]);
  assert.deepEqual(
    bodies.map((b) => b.model),
    ["small/model", "small/model", "big/model", "small/model"],
  );
});

test("only listed pairs have a stronger model, and it's off by default", () => {
  assert.equal(strongerModel("openai", "gpt-6.1-terra"), "gpt-6.2-sol");
  assert.equal(
    strongerModel("anthropic", "claude-haiku-5-5"),
    "claude-sonnet-5-6",
  );
  assert.equal(strongerModel("anthropic", "claude-sonnet-5-6"), null);
  assert.equal(strongerModel("deepseek", "deepseek-flash"), null);
  assert.equal(strongerModel("chatgpt", "gpt-6.1-terra"), null);
  assert.equal(strongerModel("custom", "anything"), null);
  assert.equal(setOption({}, "askStronger", true).askStronger, true);
  assert.throws(() => setOption({}, "askStronger", "yes"));
});
