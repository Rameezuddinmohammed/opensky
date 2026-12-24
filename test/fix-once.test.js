const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");

// Any service that speaks Chat Completions gets one fresh try when its
// reply can't run. Nothing from that reply runs.
const step = { action: "scroll", effect: "none", dy: 90 };
const call = (id, args, name = "desktop") => ({
  id,
  type: "function",
  function: { name, arguments: args },
});
const answer = (message) =>
  Response.json({
    choices: [
      {
        finish_reason: message.tool_calls ? "tool_calls" : "stop",
        message: { role: "assistant", ...message },
      },
    ],
  });
function run(replies) {
  const bodies = [];
  const actions = [];
  const answers = [];
  const errors = [];
  let frames = 0;
  const client = new CustomGateway(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "vision/model",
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
      bodies.push(JSON.parse(init.body));
      const next = replies[bodies.length - 1] ?? { content: "Done" };
      return answer(next);
    },
  );
  return client
    .ask("Scroll down")
    .then(() => ({ bodies, actions, answers, errors, frames }));
}
const fixed = { tool_calls: [call("ok", JSON.stringify({ steps: [step] }))] };

for (const [name, bad, hint] of [
  [
    "too many steps",
    { tool_calls: [call("a", JSON.stringify({ steps: Array(9).fill(step) }))] },
    /at most 8/,
  ],
  [
    "no steps",
    { tool_calls: [call("a", JSON.stringify({}))] },
    /steps array with 1 to 8/,
  ],
  [
    "a place off the picture",
    {
      tool_calls: [
        call(
          "a",
          JSON.stringify({
            steps: [{ action: "click", effect: "none", x: 1400, y: 5 }],
          }),
        ),
      ],
    },
    /x and y from 0 to 1000/,
  ],
  [
    "an app it can't open",
    {
      tool_calls: [
        call(
          "a",
          JSON.stringify({
            steps: [{ action: "open", effect: "none", text: "No Such App" }],
          }),
        ),
      ],
    },
    /Unsupported app/,
  ],
  ["broken JSON", { tool_calls: [call("a", "{steps: [")] }, /valid JSON/],
  [
    "steps written as text",
    { content: JSON.stringify({ steps: [step] }) },
    /Steps written as text/,
  ],
])
  test(`${name}: nothing runs, one fresh try on the same screen`, async () => {
    const { bodies, actions, answers, errors, frames } = await run([
      bad,
      fixed,
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(answers, ["Done"]);
    assert.equal(actions.length, 1, "only the fixed step runs");
    assert.deepEqual(actions[0], [step]);
    assert.equal(bodies.length, 3);
    const retry = bodies[1].messages.at(-1).content;
    assert.match(retry.at(-1).text, /Nothing ran in your last reply/);
    assert.match(retry.at(-1).text, hint);
    // The same picture, not a new one.
    assert.equal(frames, 2, "one picture before, one after the step");
    assert.equal(
      retry.find((p) => p.type === "image_url").image_url.url,
      bodies[0].messages.at(-1).content.find((p) => p.type === "image_url")
        .image_url.url,
    );
  });

// Each call needs its own picture: the first one runs, and the AI hears that
// the other wasn't sent, with the new picture.
test("two calls at once: the first runs, the other isn't sent", async () => {
  const both = {
    tool_calls: [
      call("a", JSON.stringify({ steps: [step] })),
      call("b", JSON.stringify({ steps: [step] })),
    ],
  };
  const { bodies, actions, answers, errors } = await run([both, fixed]);
  assert.deepEqual(errors, []);
  assert.deepEqual(answers, ["Done"]);
  // The first call, then the next reply's.
  assert.deepEqual(actions, [[step], [step]]);
  const sent = bodies[1].messages;
  const results = sent.filter((m) => m.role === "tool");
  assert.deepEqual(
    results.map((m) => m.tool_call_id),
    ["a", "b"],
  );
  assert.match(results[1].content, /Not sent/);
});

test("a second mistake in the same request stops it", async () => {
  const bad = {
    tool_calls: [call("a", JSON.stringify({ steps: Array(9).fill(step) }))],
  };
  const again = {
    tool_calls: [call("b", JSON.stringify({ steps: Array(9).fill(step) }))],
  };
  const { bodies, actions, errors } = await run([bad, again]);
  assert.equal(bodies.length, 2);
  assert.deepEqual(actions, []);
  assert.match(errors[0], /Expected 1–8 actions/);
});

test("a value out of range isn't retried", async () => {
  const bad = {
    tool_calls: [
      call(
        "a",
        JSON.stringify({
          steps: [{ action: "scroll", effect: "none", dy: 4000 }],
        }),
      ),
    ],
  };
  const { bodies, errors } = await run([bad]);
  assert.equal(bodies.length, 1);
  assert.match(errors[0], /Invalid scroll amount/);
});

test("an unknown app later in the request isn't retried", async () => {
  const open = {
    tool_calls: [
      call(
        "b",
        JSON.stringify({
          steps: [{ action: "open", effect: "none", text: "No Such App" }],
        }),
      ),
    ],
  };
  const { bodies, actions, errors } = await run([fixed, open]);
  assert.equal(actions.length, 1);
  assert.equal(bodies.length, 2);
  assert.match(errors[0], /Unsupported app/);
});
