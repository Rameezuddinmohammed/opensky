const test = require("node:test");
const assert = require("node:assert/strict");
const { Subscription } = require("../app/codex");
const { Speech } = require("../app/speech");
const { endpoint } = require("../app/local-services");
const { setImmediate: tick } = require("node:timers/promises");

// ChatGPT starts on the words said so far, and nothing it asks for runs
// until the final words are the same.
class Mock {
  messages = [];
  turns = 0;
  account() {
    return true;
  }
  async request(method, p) {
    this.messages.push({ method, p });
    if (method === "model/list")
      return { data: [{ model: "mock", inputModalities: ["image"] }] };
    if (method === "thread/start") return { thread: { id: "test" } };
    if (method === "turn/start") return { turn: { id: "turn" + ++this.turns } };
  }
  send(msg) {
    this.messages.push(msg);
  }
  close() {}
}
const audio = "data:audio/wav;base64,AA==";
function client(final, overrides = {}) {
  const events = [];
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      preferences: "",
      localVoice: true,
      askEarly: true,
      language: "en",
      local: () => false,
      request: async (url, params) => {
        if (url === endpoint("whisper") + "/health")
          return Response.json({ status: "ok" });
        return Response.json({ text: final });
      },
      frame: async (background) => {
        events.push(background ? "background frame" : "frame");
        return "sample";
      },
      act: async (steps) => {
        events.push(steps);
      },
      done: (s) => events.push(s),
      error: (e) => events.push(e),
      ...overrides,
    },
    Mock,
  );
  const turns = () =>
    bot.server.messages.filter((m) => m.method === "turn/start");
  return { bot, events, turns };
}
const call = (turnId, id = 1) => ({
  id,
  method: "item/tool/call",
  params: {
    threadId: "test",
    turnId,
    tool: "desktop",
    arguments: {
      steps: [{ action: "label", effect: "none", x: 123, y: 456, text: "Hi" }],
    },
  },
});
const steps = (events) => events.filter(Array.isArray);

test("asking early is off unless it's turned on", async () => {
  const { bot } = client("", { askEarly: false });
  assert.equal(bot.speech.guess, undefined);
  await bot.ready;
  bot.guess("find the cheapest flight to Goa");
  await tick();
  assert.equal(bot.guessing, undefined);
});

test("a guess that matches the final words carries on without a second turn", async () => {
  const { bot, events, turns } = client("Find the cheapest flight to Goa.");
  await bot.ready;
  bot.guess("find the cheapest flight to Goa");
  await bot.guessing.started;
  assert.equal(turns().length, 1);
  assert.deepEqual(events, ["background frame"]);
  // ChatGPT asks to act before the words are final: it waits.
  bot.server.onEvent(call("turn1"));
  await tick();
  assert.deepEqual(steps(events), []);
  await bot.ask(null, audio);
  await tick();
  assert.equal(turns().length, 1);
  assert.equal(steps(events).length, 1);
  assert.equal(bot.guessesUsed, 1);
  assert.equal(bot.guessesDropped ?? 0, 0);
});

test("a guess that doesn't match is cancelled and nothing from it runs", async () => {
  const { bot, events, turns } = client(
    "Find the cheapest flight to Goa next Friday.",
  );
  await bot.ready;
  bot.guess("find the cheapest flight to Goa");
  await bot.guessing.started;
  bot.server.onEvent(call("turn1"));
  await tick();
  await bot.ask(null, audio);
  await tick();
  assert.deepEqual(steps(events), []);
  const stopped = bot.server.messages.find(
    (m) => m.method === "turn/interrupt",
  );
  assert.equal(stopped.p.turnId, "turn1");
  // The held request gets an answer that says nothing ran.
  assert(
    bot.server.messages.some((m) => m.id === 1 && m.result?.success === false),
  );
  assert.equal(turns().length, 2);
  const input = turns()[1].p.input.map((part) => part.text);
  assert(input.some((text) => /next Friday/.test(text)));
  assert(input.some((text) => /cancelled\. Nothing from it ran/.test(text)));
  assert.equal(bot.guessesDropped, 1);
  // The new turn works as usual.
  bot.server.onEvent(call("turn2", 2));
  await tick();
  assert.equal(steps(events).length, 1);
});

test("words that stay on this computer are never sent early", async () => {
  const { bot, turns } = client("", {
    local: (text) => /workflows/i.test(text),
  });
  await bot.ready;
  for (const text of ["list workflows", "scroll down", "new tab"])
    bot.guess(text);
  await tick();
  assert.equal(turns().length, 0);
});

test("a request gets at most two guesses", async () => {
  const { bot, turns } = client("Find a hotel in Goa.");
  await bot.ready;
  for (const text of ["find a", "find a hotel", "find a hotel in"]) {
    bot.guess(text);
    await bot.guessing?.started;
    // They went on talking.
    bot.dropGuess();
  }
  assert.equal(turns().length, 2);
  await bot.ask(null, audio);
  assert.equal(turns().length, 3);
  // The next request can guess again.
  bot.current = null;
  bot.guess("open my calendar for tomorrow");
  await bot.guessing.started;
  assert.equal(turns().length, 4);
});

test("Stop drops a guess, and nothing from it runs", async () => {
  const { bot, events } = client("");
  await bot.ready;
  bot.guess("find the cheapest flight to Goa");
  await bot.guessing.started;
  bot.server.onEvent(call("turn1"));
  bot.interrupt();
  await tick();
  assert.equal(bot.guessing, null);
  assert.equal(bot.current, null);
  assert.deepEqual(steps(events), []);
  assert(bot.server.messages.some((m) => m.method === "turn/interrupt"));
});

test("a first step that already ran while they talked rules the guess out", async () => {
  const { bot, events } = client("");
  await bot.ready;
  bot.guess("find the cheapest flight to Goa");
  await bot.guessing.started;
  bot.server.onEvent(call("turn1"));
  const kept = await bot.keepGuess(
    "find the cheapest flight to Goa",
    { step: {} },
    bot.generation,
  );
  assert.equal(kept, false);
  assert.deepEqual(steps(events), []);
});

test("a guess started before Stop never becomes the live turn", async () => {
  const { bot, turns } = client("");
  await bot.ready;
  bot.guess("find the cheapest flight to Goa");
  const started = bot.guessing.started;
  bot.interrupt();
  await started;
  await tick();
  assert.equal(bot.current, null);
  // If its turn started, it was stopped straight away.
  assert.equal(
    bot.server.messages.filter((m) => m.method === "turn/interrupt").length,
    turns().length,
  );
});

test("speech guesses at a pause and takes it back when talking goes on", async () => {
  const guesses = [];
  let dropped = 0;
  const speech = new Speech(
    () => {},
    () => {},
    undefined,
    16000,
  );
  speech.useLocalTranscription(async () => "find the cheapest flight");
  speech.guess = (text) => guesses.push(text);
  speech.unguess = () => dropped++;
  const loud = Buffer.alloc(16000 / 25, 20);
  const quiet = Buffer.alloc(16000 / 25, 0);
  for (let i = 0; i < 20; i++) speech.push(loud);
  for (let i = 0; i < speech.pauseBlocks - 7; i++) speech.push(quiet);
  await tick();
  await tick();
  assert.deepEqual(guesses, ["find the cheapest flight"]);
  for (let i = 0; i < 6; i++) speech.push(loud);
  assert.equal(dropped, 1);
});
