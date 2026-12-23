const test = require("node:test");
const assert = require("node:assert/strict");
const { laterAsk, Later } = require("../app/later");
const { Subscription } = require("../app/codex");
const { CustomGateway } = require("../app/vercel");
const { setOption } = require("../app/options");

// Ask and come back: the question goes to the AI in the background, the bar
// is free at once, and the answer waits until the bar has nothing to show.

test("words that ask for an answer later give the question", () => {
  const cases = {
    "take your time and compare these two phone plans":
      "Compare these two phone plans",
    "Which of these flights is cheapest overall? Get back to me.":
      "Which of these flights is cheapest overall?",
    "look into why my laptop battery drains so fast and let me know later":
      "Why my laptop battery drains so fast",
    "no rush, what's the best way to split this bill between four people":
      "What's the best way to split this bill between four people",
    "summarize this contract in the background": "Summarize this contract",
    "find a cheaper option for this, come back to me when you're done":
      "Find a cheaper option for this",
  };
  for (const [said, question] of Object.entries(cases))
    assert.equal(laterAsk(said), question, said);
  for (const said of [
    "open Spotify",
    "what time is it",
    "come back",
    "take your time",
    "scroll down and click send",
    "",
  ])
    assert.equal(laterAsk(said), undefined, said);
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("answers come back one at a time, and at most two are under way", async () => {
  const shown = [];
  const later = new Later({ deliver: (job) => shown.push(job) });
  const answers = [];
  const ask = (question) =>
    later.start(
      question,
      () =>
        new Promise((resolve) => answers.push(() => resolve(question + "!"))),
    );
  const a = ask("first");
  const b = ask("second");
  assert.ok(a && b);
  assert.equal(ask("third"), false, "a third waits for one of the two");
  assert.equal(later.busy, 2);
  await tick();
  answers[1]();
  answers[0]();
  await tick();
  await tick();
  assert.deepEqual(
    shown.map((job) => job.answer),
    ["second!"],
    "only one answer at a time",
  );
  assert.equal(later.seen(b.id), b);
  later.flush();
  assert.deepEqual(
    shown.map((job) => job.answer),
    ["second!", "first!"],
  );
});

test("Stop cancels questions under way and answers that wait", async () => {
  const shown = [];
  const later = new Later({ deliver: (job) => shown.push(job) });
  let aborted, finish;
  later.start("slow", (signal) => {
    signal.addEventListener("abort", () => (aborted = true));
    return new Promise((resolve) => (finish = resolve));
  });
  await tick();
  assert.equal(later.cancel(), 1);
  assert.equal(aborted, true);
  finish("too late");
  await tick();
  await tick();
  assert.deepEqual(shown, [], "nothing shows after Stop");
});

test("a question that fails comes back as a failure, not an answer", async () => {
  const shown = [];
  const later = new Later({ deliver: (job) => shown.push(job) });
  later.start("hard", async () => {
    throw Error("Custom gateway returned 500.");
  });
  await tick();
  await tick();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].answer, undefined);
  assert.equal(shown[0].failed, "Custom gateway returned 500.");
});

function gateway(options, reply = "Plan B is cheaper by $4 a month.") {
  const bodies = [];
  let release;
  const client = new CustomGateway(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "small/model",
      preferences: "Be brief.",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AAAA",
      act: async () => "Done",
      done() {},
      error() {},
      ...options,
    },
    async (_, init) => {
      bodies.push(JSON.parse(init.body));
      if (release === undefined)
        await new Promise((resolve) => (release = resolve));
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: reply },
          },
        ],
      });
    },
  );
  return { client, bodies, release: () => release() };
}

test("a background question only reads, on the stronger model, apart from the turn on screen", async () => {
  const { client, bodies, release } = gateway({ laterModel: "big/model" });
  const answer = client.ponder(
    "Which plan is cheaper?",
    "data:image/jpeg;base64,BBBB",
    new AbortController().signal,
  );
  await tick();
  // The person moves on: a new request and Listening don't touch it.
  client.interrupt();
  release();
  assert.equal(await answer, "Plan B is cheaper by $4 a month.");
  const [body] = bodies;
  assert.equal(body.model, "big/model");
  assert.equal(body.tools, undefined, "no way to act");
  assert.match(body.messages[0].content, /cannot act on the computer/);
  assert.match(body.messages[0].content, /Be brief\./);
  assert.deepEqual(body.messages[1].content, [
    { type: "text", text: "Which plan is cheaper?" },
    { type: "image_url", image_url: { url: "data:image/jpeg;base64,BBBB" } },
  ]);
});

test("without a stronger model, a background question uses their own", async () => {
  const { client, bodies, release } = gateway({});
  const answer = client.ponder("Why?", "", new AbortController().signal);
  await tick();
  release();
  await answer;
  assert.equal(bodies[0].model, "small/model");
  assert.equal(bodies[0].messages[1].content.length, 1, "no picture, no image");
});

class Server {
  messages = [];
  threads = 0;
  constructor() {
    Server.last = this;
  }
  account() {
    return true;
  }
  send(message) {
    this.messages.push({ method: "reply", p: message });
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
    if (method === "thread/start")
      return {
        thread: { id: this.threads++ ? "later" + this.threads : "main" },
      };
    if (method === "turn/start") return { turn: { id: "turn-" + p.threadId } };
    if (method === "turn/interrupt") return {};
  }
  close() {}
}

function chatgpt() {
  return new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      preferences: "",
      language: "en",
      frame: async () => "sample",
      act: async () => {},
      done() {},
      error() {},
    },
    Server,
  );
}

test("ChatGPT answers in its own thread with no tools, at its highest level", async () => {
  const bot = chatgpt();
  await bot.ready;
  const answer = bot.ponder(
    "Which plan is cheaper?",
    "data:image/jpeg;base64,BBBB",
    new AbortController().signal,
  );
  await tick();
  await tick();
  const server = bot.server;
  const start = server.messages.filter((m) => m.method === "thread/start")[1];
  assert.deepEqual(start.p.dynamicTools, [], "no way to act");
  assert.equal(start.p.sandbox, "read-only");
  const turn = server.messages.filter((m) => m.method === "turn/start")[0];
  assert.equal(turn.p.threadId, "later2");
  assert.equal(turn.p.effort, "high");
  // It asks to run something: turned down, since it has no tools.
  await bot.receive({
    id: 7,
    method: "item/tool/call",
    params: { threadId: "later2", turnId: "turn-later2", tool: "desktop" },
  });
  assert.deepEqual(server.messages.at(-1).p, {
    id: 7,
    result: { success: false, contentItems: [] },
  });
  for (const delta of ["Plan B ", "is cheaper."])
    await bot.receive({
      method: "item/agentMessage/delta",
      params: { threadId: "later2", delta },
    });
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "later2", turn: { status: "completed" } },
  });
  assert.equal(await answer, "Plan B is cheaper.");
  assert.equal(bot.laterThreads.size, 0);
});

test("Stop interrupts a ChatGPT background question", async () => {
  const bot = chatgpt();
  await bot.ready;
  const controller = new AbortController();
  const answer = bot.ponder("Why?", "", controller.signal);
  await tick();
  await tick();
  controller.abort();
  await assert.rejects(answer, /Stopped/);
  assert.ok(
    bot.server.messages.some(
      (m) => m.method === "turn/interrupt" && m.p.threadId === "later2",
    ),
  );
});

test("answering in the background is a saved setting, off by default", () => {
  assert.equal(setOption({}, "comeBack", true).comeBack, true);
  assert.throws(() => setOption({}, "comeBack", "yes"));
});
