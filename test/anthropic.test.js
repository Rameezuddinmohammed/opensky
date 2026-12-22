const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const {
  Anthropic,
  anthropicModels,
  translate,
  reply,
} = require("../app/anthropic");
const { recognize, serviceName } = require("../app/ai");
const {
  saveConfig,
  readKey,
  availableKey,
  defaults,
} = require("../app/providers");
const { checkKey } = require("../app/connections");

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from("enc:" + text),
  decryptString: (data) => data.toString().slice(4),
};

// A small stand-in for Anthropic's Messages API that keeps every request.
function server(answer) {
  const seen = [];
  const http_ = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const parsed = body ? JSON.parse(body) : null;
      seen.push({ url: req.url, headers: req.headers, body: parsed });
      const [status, data] = answer(parsed, seen.length, req);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    });
  });
  return new Promise((resolve) =>
    http_.listen(0, "127.0.0.1", () => {
      const root = "http://127.0.0.1:" + http_.address().port;
      // Send the client's requests here instead of to Anthropic.
      const request = (url, init) =>
        fetch(url.replace("https://api.anthropic.com", root), init);
      resolve({ seen, request, close: () => http_.close() });
    }),
  );
}
function client(request, overrides = {}) {
  return new Anthropic(
    "sk-ant-synthetic",
    {
      model: defaults.anthropic,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AAAA",
      act: assert.fail,
      error: assert.fail,
      done: assert.fail,
      ...overrides,
    },
    request,
  );
}
const tool = (id, steps) => ({
  content: [
    { type: "text", text: "Scrolling." },
    { type: "tool_use", id, name: "desktop", input: { steps } },
  ],
  stop_reason: "tool_use",
});

test("a screen request goes to the Messages API with Anthropic's own headers", async () => {
  const mock = await server(() => [
    200,
    {
      content: [{ type: "text", text: "A browser window" }],
      stop_reason: "end_turn",
    },
  ]);
  const answers = [];
  await client(mock.request, { done: (text) => answers.push(text) }).ask(
    "What is on my screen?",
  );
  mock.close();
  assert.deepEqual(answers, ["A browser window"]);
  const [{ url, headers, body }] = mock.seen;
  assert.equal(url, "/v1/messages");
  assert.equal(headers["x-api-key"], "sk-ant-synthetic");
  assert.equal(headers["anthropic-version"], "2023-06-01");
  assert.equal(headers.authorization, undefined, "no bearer key");
  assert.equal(body.model, "claude-haiku-5-5");
  assert.ok(body.max_tokens > 0);
  assert.equal(body.tools[0].name, "desktop");
  assert.equal(body.tools[0].input_schema.type, "object");
  assert.equal(body.tool_choice.disable_parallel_tool_use, true);
  // The instructions and the tool are marked for reuse.
  assert.deepEqual(body.system.at(-1).cache_control, { type: "ephemeral" });
  assert.equal(body.messages.length, 1);
  assert.deepEqual(body.messages[0].content.at(-1), {
    type: "image",
    source: { type: "base64", media_type: "image/jpeg", data: "AAAA" },
  });
});

test("steps run, and their result goes back inside the next message", async () => {
  const mock = await server((body, n) =>
    n === 1
      ? [200, tool("toolu_1", [{ action: "scroll", effect: "none", dy: 90 }])]
      : [
          200,
          {
            content: [{ type: "text", text: "Done" }],
            stop_reason: "end_turn",
          },
        ],
  );
  const actions = [];
  const answers = [];
  await client(mock.request, {
    act: async (steps) => {
      actions.push(steps);
      return "Scrolled";
    },
    done: (text) => answers.push(text),
  }).ask("Scroll down");
  mock.close();
  assert.equal(actions.length, 1);
  assert.equal(actions[0][0].action, "scroll");
  assert.deepEqual(answers, ["Done"]);
  const second = mock.seen[1].body.messages;
  // user, assistant, user: never two in a row from one side.
  assert.deepEqual(
    second.map((m) => m.role),
    ["user", "assistant", "user"],
  );
  assert.equal(second[1].content.at(-1).type, "tool_use");
  assert.equal(second[1].content.at(-1).id, "toolu_1");
  assert.deepEqual(second[2].content[0], {
    type: "tool_result",
    tool_use_id: "toolu_1",
    content: "Scrolled",
  });
  assert.equal(second[2].content.at(-1).type, "image");
});

test("a reply cut off at the length limit runs nothing", async () => {
  const mock = await server(() => [
    200,
    {
      ...tool("toolu_1", [{ action: "scroll", effect: "none", dy: 90 }]),
      stop_reason: "max_tokens",
    },
  ]);
  const errors = [];
  await client(mock.request, { error: (e) => errors.push(e) }).ask(
    "Scroll down",
  );
  mock.close();
  assert.deepEqual(errors, ["The model sent an invalid response."]);
});

test("a busy or refused request says so plainly", async () => {
  for (const [status, message] of [
    [401, "Check your Anthropic API key."],
    [429, "Anthropic rate limit reached. Try again shortly."],
    [529, "Anthropic is busy. Try again shortly."],
  ]) {
    const mock = await server(() => [status, { type: "error" }]);
    const errors = [];
    await client(mock.request, { error: (e) => errors.push(e) }).ask("Hi");
    mock.close();
    assert.deepEqual(errors, [message]);
  }
});

test("translation merges turns and leaves out empty text", () => {
  const { system, messages } = translate([
    { role: "system", content: "Be brief." },
    { role: "user", content: "Earlier" },
    { role: "assistant", content: "  " },
    { role: "user", content: [{ type: "text", text: "Now" }] },
  ]);
  assert.equal(system[0].text, "Be brief.");
  assert.deepEqual(messages, [
    {
      role: "user",
      content: [
        { type: "text", text: "Earlier" },
        { type: "text", text: "Now" },
      ],
    },
  ]);
  assert.deepEqual(reply({ content: [] }), { role: "assistant", content: "" });
  assert.equal(reply(null), null);
});

test("the model list keeps Claude models and sends the key the Anthropic way", async () => {
  const mock = await server(() => [
    200,
    {
      data: [
        { id: "claude-sonnet-5-6", type: "model" },
        { id: "claude-haiku-5-5", type: "model" },
        { id: "not a model id", type: "model" },
      ],
    },
  ]);
  const list = await anthropicModels("sk-ant-synthetic", mock.request);
  mock.close();
  assert.deepEqual(list, [
    { id: "claude-haiku-5-5" },
    { id: "claude-sonnet-5-6" },
  ]);
  assert.equal(mock.seen[0].headers["x-api-key"], "sk-ant-synthetic");
  assert.equal(mock.seen[0].headers["anthropic-version"], "2023-06-01");
});

test("checking a key reads the model list with the version header", async () => {
  const mock = await server(() => [200, { data: [] }]);
  await checkKey(
    "anthropic",
    "claude-haiku-5-5",
    "sk-ant-synthetic",
    mock.request,
  );
  mock.close();
  assert.equal(mock.seen[0].url, "/v1/models");
  assert.equal(mock.seen[0].headers["anthropic-version"], "2023-06-01");
  const bad = await server(() => [401, {}]);
  await assert.rejects(
    checkKey("anthropic", "claude-haiku-5-5", "sk-ant-wrong", bad.request),
    /didn’t accept this key/,
  );
  bad.close();
});

test("an Anthropic key is recognized, saved apart and suggested when it is the only one", () => {
  assert.equal(recognize("sk-ant-api03-abc").service, "Anthropic");
  assert.equal(serviceName("anthropic"), "Anthropic");
  const prefs = {
    provider: "anthropic",
    model: defaults.anthropic,
    preferences: "",
  };
  const saved = saveConfig(
    {},
    { ...prefs, key: "sk-ant-synthetic" },
    storage,
    {},
  );
  assert.equal(readKey("anthropic", saved, storage, {}), "sk-ant-synthetic");
  assert.throws(
    () =>
      saveConfig(
        {},
        {
          provider: "openai",
          model: "gpt-6.1-terra",
          preferences: "",
          key: "sk-ant-x",
        },
        storage,
        {},
      ),
    /Choose Anthropic for this key/,
  );
  assert.equal(
    availableKey({}, { ANTHROPIC_API_KEY: "sk-ant-x" }),
    "anthropic",
  );
  // Adding it doesn't change which key wins when there are others.
  assert.equal(
    availableKey(
      {},
      { ANTHROPIC_API_KEY: "sk-ant-x", OPENROUTER_API_KEY: "sk-or-x" },
    ),
    "openrouter",
  );
});
