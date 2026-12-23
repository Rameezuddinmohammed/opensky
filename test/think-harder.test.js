const test = require("node:test");
const assert = require("node:assert/strict");
const { difficulty, Budget, pick } = require("../app/effort");
const { Subscription } = require("../app/codex");
const { CustomGateway } = require("../app/vercel");
const { codexModels } = require("../app/providers");
const { setOption } = require("../app/options");

// Plain commands keep low effort. Requests that ask to work something out
// get more, within an hourly cap, and the bar says so.

test("plain commands stay low and reasoning requests get more", () => {
  for (const text of [
    "open Spotify",
    "scroll down",
    "click send",
    "press enter",
    "go back",
    "",
  ])
    assert.equal(difficulty(text), "low", text);
  for (const text of [
    "compare these two laptops and tell me which is cheaper",
    "figure out why this spreadsheet total is wrong",
    "plan my week around the three meetings on my calendar",
  ])
    assert.notEqual(difficulty(text), "low", text);
  assert.equal(
    difficulty(
      "go through every invoice in this folder, then add up the totals and compare them with the bank statement",
    ),
    "high",
  );
});

test("the hourly cap stops extra thinking and frees up after an hour", () => {
  let now = 0;
  const budget = new Budget({ perHour: 2, now: () => now });
  assert.equal(budget.take(), true);
  assert.equal(budget.take(), true);
  assert.equal(budget.take(), false);
  now = 3600001;
  assert.equal(budget.left(), 2);
});

test("the level never goes above what the model lists", () => {
  assert.equal(pick("high", ["low", "medium", "high"]), "high");
  assert.equal(pick("high", ["low", "medium"]), "medium");
  assert.equal(pick("medium", ["low"]), "low");
  // A catalog that lists nothing gets medium at most.
  assert.equal(pick("high", []), "medium");
  assert.deepEqual(
    codexModels([
      {
        model: "m",
        inputModalities: ["image"],
        supportedReasoningEfforts: [
          { reasoningEffort: "low" },
          { reasoningEffort: "high" },
          { reasoningEffort: "xhigh" },
        ],
      },
    ])[0].efforts,
    ["low", "high"],
  );
});

class Mock {
  messages = [];
  turns = 0;
  refuse = false;
  account() {
    return true;
  }
  async request(method, p) {
    this.messages.push({ method, p });
    if (method === "model/list")
      return {
        data: [
          {
            model: "mock",
            inputModalities: ["image"],
            supportedReasoningEfforts: ["low", "medium", "high"],
          },
        ],
      };
    if (method === "thread/start") return { thread: { id: "test" } };
    if (method === "turn/start") {
      if (this.refuse && p.effort !== "low") throw Error("unsupported effort");
      return { turn: { id: "turn" + ++this.turns } };
    }
  }
  close() {}
}
function chatgpt(budget, refuse = false) {
  const statuses = [];
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      language: "en",
      thinkHarder: budget,
      frame: async () => "sample",
      act: async () => {},
      done() {},
      error() {},
    },
    Mock,
  );
  bot.server.refuse = refuse;
  const efforts = () =>
    bot.server.messages
      .filter((m) => m.method === "turn/start")
      .map((m) => m.p.effort);
  return { bot, statuses, efforts };
}

test("ChatGPT keeps low effort unless thinking harder is on", async () => {
  const { bot, efforts, statuses } = chatgpt(null);
  await bot.ready;
  await bot.ask("compare these two laptops and pick the cheaper one");
  assert.deepEqual(efforts(), ["low"]);
  assert.ok(!statuses.includes("Thinking harder…"));
});

test("ChatGPT thinks harder on a hard request, shows it, and counts it", async () => {
  const budget = new Budget({ perHour: 1 });
  const { bot, efforts, statuses } = chatgpt(budget);
  await bot.ready;
  await bot.ask("scroll down");
  await bot.ask("figure out why this total is wrong and then fix the formula");
  await bot.ask("compare these two laptops and pick the cheaper one");
  assert.deepEqual(efforts(), ["low", "high", "low"], "the cap holds");
  assert.equal(statuses.filter((s) => s === "Thinking harder…").length, 1);
});

test("a model that refuses the higher level still gets the request", async () => {
  const { bot, efforts } = chatgpt(new Budget(), true);
  await bot.ready;
  await bot.ask("figure out why this total is wrong and then fix the formula");
  assert.deepEqual(efforts(), ["high", "low"]);
  assert.ok(bot.current, "the low-effort turn runs");
});

function gateway(options) {
  const models = [];
  const statuses = [];
  const client = new CustomGateway(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "small/model",
      preferences: "",
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      frame: async () => "data:image/jpeg;base64,AAAA",
      act: async () => "Done",
      done() {},
      error() {},
      ...options,
    },
    async (_, init) => {
      models.push(JSON.parse(init.body).model);
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Done" },
          },
        ],
      });
    },
  );
  return { client, models, statuses };
}

test("other services send a hard request to the stronger model", async () => {
  const { client, models, statuses } = gateway({
    thinkHarder: new Budget(),
    harderModel: "big/model",
  });
  await client.ask("scroll down");
  await client.ask("compare these two laptops and pick the cheaper one");
  assert.deepEqual(models, ["small/model", "big/model"]);
  assert.ok(statuses.includes("Thinking harder…"));
});

test("without a stronger model or the setting, nothing changes", async () => {
  for (const options of [
    { thinkHarder: new Budget(), harderModel: null },
    { thinkHarder: null, harderModel: "big/model" },
  ]) {
    const { client, models } = gateway(options);
    await client.ask("compare these two laptops and pick the cheaper one");
    assert.deepEqual(models, ["small/model"]);
  }
});

test("thinking harder is a saved setting, off by default", () => {
  assert.equal(setOption({}, "thinkHarder", true).thinkHarder, true);
  assert.throws(() => setOption({}, "thinkHarder", "yes"));
});
