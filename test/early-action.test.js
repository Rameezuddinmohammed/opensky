const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: tick } = require("node:timers/promises");
const { endpoint } = require("../app/local-services");
const LocalVision = require("../app/local-vision");
const { Vercel } = require("../app/vercel");
const { LocalCommands } = require("../app/commands");
const { Speech } = require("../app/speech");
const {
  earlyPlan,
  settleEarly,
  earlyNote,
  maxProbes,
} = require("../app/early");

const flush = async () => {
  for (let i = 0; i < 20; i++) await tick();
};

test("only a safe first step followed by more words can start early", () => {
  const shortcuts = new LocalCommands();
  const plan = (text, language) => earlyPlan(text, shortcuts, language);

  assert.deepEqual(plan("Open Chrome and search for flights to Goa."), {
    clause: "open chrome",
    step: { action: "open", text: "chrome" },
    rest: "search for flights to goa",
    key: JSON.stringify({ action: "open", text: "chrome" }),
  });
  assert.equal(
    plan("Scroll down, then click the second result").step.action,
    "scroll",
  );
  assert.equal(plan("Open Notes. Then write a list").clause, "open notes");
  assert.equal(
    plan("Hey Opensky, open the calculator app and add 2 and 2").clause,
    "open the calculator app",
  );

  // Nothing after the joining word yet, or no joining word at all.
  assert.equal(plan("Open Chrome and"), null);
  assert.equal(plan("Open Chrome"), null);
  assert.equal(plan("Open Chrome and search for cats", "es"), null);
  // The first clause has to be a listed app, a folder or a scroll.
  assert.equal(plan("Click the blue button and open Chrome"), null);
  assert.equal(plan("Type hello and press enter"), null);
  assert.equal(plan("Press enter and then scroll down"), null);
  assert.equal(plan("Open my secret app and look around"), null);
  assert.equal(plan("Search for cats and open Chrome"), null);
  // A change of mind waits for the end of the sentence.
  assert.equal(plan("Open Chrome and, no wait, Firefox"), null);
  assert.equal(plan("Open Chrome and actually never mind"), null);
  assert.equal(plan("Open Chrome and stop"), null);
});

test("the rest is checked again against the whole sentence", async () => {
  const shortcuts = new LocalCommands();
  const early = {
    ...earlyPlan("open chrome and search", shortcuts),
    promise: Promise.resolve(),
  };
  assert.deepEqual(
    await settleEarly(
      early,
      "Open Chrome and search for cats.",
      shortcuts,
      "auto",
    ),
    { text: "search for cats" },
  );
  // A correction stays in the rest, for the AI to follow.
  assert.deepEqual(
    await settleEarly(
      early,
      "Open Chrome and, no wait, open Firefox instead",
      shortcuts,
      "auto",
    ),
    { text: "no wait, open firefox instead" },
  );
  // The whole sentence no longer starts with the step that ran.
  assert.match(
    (await settleEarly(early, "Open Safari and search", shortcuts, "auto"))
      .stop,
    /say it again/,
  );
  // A failed or stopped step ends the request.
  const failed = {
    ...early,
    promise: Promise.reject(Error("Paused · You took control")),
  };
  failed.promise.catch(() => {});
  assert.deepEqual(
    await settleEarly(failed, "Open Chrome and search", shortcuts, "auto"),
    { stop: "Paused · You took control" },
  );
  assert.equal(
    earlyNote(early, "search for cats"),
    "Already done while I was speaking: open chrome. Now do only this: search for cats",
  );
});

function speech(transcripts, run = async () => "ran") {
  const calls = { recognize: 0, run: [], submit: [] };
  const signals = [];
  const s = new Speech(
    () => {},
    (audio, pending, early) => calls.submit.push(early),
    undefined,
    16000,
  );
  s.useLocalTranscription(
    async (_audio, signal) => {
      signals.push(signal);
      return transcripts[calls.recognize++] ?? "";
    },
    undefined,
    () => false,
    {
      find: (text) => earlyPlan(text, new LocalCommands()),
      run: (plan) => {
        calls.run.push(plan.step);
        return run(plan);
      },
    },
  );
  const loud = Buffer.alloc(16000 / 25, 20);
  const quiet = Buffer.alloc(16000 / 25, 0);
  // Speech has short gaps between words, so steady sound isn't mistaken for
  // the room.
  let spoken = 0;
  const input = (n, isLoud = true) => {
    for (let i = 0; i < n; i++)
      s.push(isLoud && ++spoken % 10 !== 7 ? loud : quiet);
  };
  return { s, calls, input, signals };
}

test("a first step starts mid-sentence only after two transcripts agree", async () => {
  const { s, calls, input } = speech([
    "Open Chrome and",
    "Open Chrome and search",
    "Open Chrome and search for cats",
  ]);
  input(40);
  await flush();
  // “and” alone isn’t enough.
  assert.deepEqual(calls.run, []);
  input(25);
  await flush();
  assert.deepEqual(calls.run, []);
  input(25);
  await flush();
  assert.deepEqual(calls.run, [{ action: "open", text: "chrome" }]);
  // It runs once per request, and the request still ends with the pause.
  input(25);
  await flush();
  assert.equal(calls.run.length, 1);
  assert.equal(s.started.clause, "open chrome");
  input(60, false);
  await flush();
  assert.equal(calls.submit.length, 1);
  assert.equal(calls.submit[0].clause, "open chrome");
  assert.equal(s.started, null);
});

test("a disagreeing or doubtful transcript starts nothing", async () => {
  const { calls, input } = speech([
    "Open Chrome and search",
    "Open Safari and search",
    "Open Safari and, no wait",
    "Open Safari and no wait Chrome",
  ]);
  input(40);
  await flush();
  for (let i = 0; i < 3; i++) {
    input(25);
    await flush();
  }
  assert.deepEqual(calls.run, []);
});

test("checks stop during the pause and are bounded per request", async () => {
  const { calls, input } = speech(Array(20).fill("Open the pod bay doors"));
  input(40);
  await flush();
  assert.equal(calls.recognize, 1);
  // A pause brings only the usual early transcript, not a check.
  input(10, false);
  await flush();
  assert.equal(calls.recognize, 2);
  for (let i = 0; i < 10; i++) {
    input(25);
    await flush();
  }
  assert.equal(calls.recognize, maxProbes + 1);
  assert.deepEqual(calls.run, []);
});

test("a new request or Stop abandons a check in flight", async () => {
  let release;
  const { s, calls, input, signals } = speech([], () => {});
  s.early.find = () => assert.fail("a stale check must not count");
  s.recognize = (_audio, signal) => {
    signals.push(signal);
    calls.recognize++;
    return new Promise((resolve) => (release = resolve));
  };
  input(40);
  assert.equal(calls.recognize, 1);
  s.reset();
  assert.equal(signals[0].aborted, true);
  release("Open Chrome and search");
  await flush();
  assert.deepEqual(calls.run, []);
});

test("the app can refuse to act early", async () => {
  const { calls, input } = speech(
    ["Open Chrome and search", "Open Chrome and search for"],
    () => undefined,
  );
  input(40);
  await flush();
  input(25);
  await flush();
  assert.equal(calls.run.length, 1);
  assert.equal(calls.submit.length, 0);
});

// The same client set-up as early-transcription.test.js, with the app's
// permission to act early.
function client(Client, transcripts, { allowed = true, act } = {}) {
  const actions = [],
    replies = [];
  let n = 0;
  const c = new Client(
    null,
    {
      baseUrl: "https://gateway.example.com/v1",
      canActEarly: () => allowed,
      arm() {},
      cancel() {},
      status() {},
      done: (text) => replies.push(text),
      // A local model that isn't installed only matters for the AI's turn.
      error() {},
      frame: assert.fail,
      act:
        act ??
        (async (steps, local) => {
          assert.equal(local, true);
          actions.push(...steps);
        }),
    },
    async (url) => {
      assert.equal(url, endpoint("whisper") + "/inference");
      return Response.json({ text: transcripts[n++] ?? "" });
    },
  );
  const sound = Buffer.alloc(c.rate / 25, 20);
  const silence = Buffer.alloc(c.rate / 25);
  let spoken = 0;
  const input = (count, loud = true) => {
    for (let i = 0; i < count; i++)
      c.audio(loud && ++spoken % 10 !== 7 ? sound : silence);
  };
  // Talk for 1.8 seconds, long enough for three checks.
  const speak = async () => {
    for (const count of [40, 25, 25]) {
      input(count);
      await flush();
    }
  };
  return { c, input, speak, actions, replies };
}

for (const Client of [LocalVision, Vercel]) {
  test(
    Client.name + " opens an app while the person keeps talking",
    async () => {
      const { speak, input, actions, replies } = client(Client, [
        "Open Chrome and",
        "Open Chrome and scroll",
        "Open Chrome and scroll",
        // The transcript of the whole request, during the pause.
        "Open Chrome and scroll down.",
      ]);
      await speak();
      assert.deepEqual(actions, [{ action: "open", text: "chrome" }]);
      assert.deepEqual(replies, []);
      input(60, false);
      await flush();
      // The rest is a built-in command too, so it stays on this computer.
      assert.deepEqual(actions, [
        { action: "open", text: "chrome" },
        { action: "scroll", dy: 600 },
      ]);
      assert.deepEqual(replies, ["Done · scroll down"]);
    },
  );

  test(Client.name + " waits for the pause when the app says no", async () => {
    const { speak, input, actions } = client(
      Client,
      // No checks while talking, so the first transcript is the final one.
      ["Open Chrome."],
      { allowed: false },
    );
    await speak();
    assert.deepEqual(actions, []);
    input(60, false);
    await flush();
    assert.deepEqual(actions, [{ action: "open", text: "chrome" }]);
  });

  test(
    Client.name + " acts on nothing more if the early step fails",
    async () => {
      const tried = [];
      const { speak, input, replies } = client(
        Client,
        [
          "Open Chrome and",
          "Open Chrome and scroll",
          "Open Chrome and scroll",
          "Open Chrome and scroll down",
        ],
        {
          act: async (steps) => {
            tried.push(...steps);
            throw Error("Paused · You took control");
          },
        },
      );
      await speak();
      input(60, false);
      await flush();
      assert.deepEqual(tried, [{ action: "open", text: "chrome" }]);
      assert.deepEqual(replies, ["Paused · You took control"]);
    },
  );

  test(
    Client.name + " acts on nothing more if the sentence changed",
    async () => {
      const { speak, input, actions, replies } = client(Client, [
        "Open Chrome and",
        "Open Chrome and scroll",
        "Open Chrome and scroll",
        "Open Safari and scroll down",
      ]);
      await speak();
      input(60, false);
      await flush();
      assert.deepEqual(actions, [{ action: "open", text: "chrome" }]);
      assert.match(replies[0], /say it again/);
    },
  );
}

test("the AI gets only the rest, and knows what already ran", async () => {
  const { CustomGateway } = require("../app/vercel");
  const bodies = [],
    events = [];
  const client = new CustomGateway(
    "sample",
    {
      baseUrl: "https://gateway.example.com/v1",
      model: "vision",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "image-1",
      act: async (steps) => events.push(steps),
      done: (text) => events.push(text),
      error: (text) => events.push({ error: text }),
    },
    async (url, init) => {
      if (url === endpoint("whisper") + "/inference")
        return Response.json({ text: "Open Chrome, and search for cats." });
      bodies.push(JSON.parse(init.body));
      return Response.json({
        choices: [{ message: { role: "assistant", content: "Done" } }],
      });
    },
  );
  const shortcuts = new LocalCommands();
  const early = {
    ...earlyPlan("open chrome and search", shortcuts),
    promise: Promise.resolve(),
  };
  await client.ask(null, "data:audio/wav;base64,YXVkaW8=", null, early);
  assert.deepEqual(events, ["Done"]);
  assert.equal(bodies.length, 1);
  assert.equal(
    bodies[0].messages.at(-1).content[0].text,
    "Already done while I was speaking: open chrome. Now do only this: search for cats",
  );
});
