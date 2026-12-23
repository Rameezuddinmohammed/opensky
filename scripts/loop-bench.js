// How many requests a three-step task costs through the AI, and whether it
// finishes when the model makes a mistake on the way. A scripted model plays
// the AI over the Chat Completions format that DeepSeek, OpenRouter, Vercel,
// TrustedRouter, Anthropic and custom endpoints share. Nothing is sent
// anywhere, and no key, screen or microphone is needed.
//
//   npm run bench:loop
//   npm run bench:loop -- --app ../other-checkout/app   (compare a version)
//   npm run bench:loop -- --json                          (one line per case)
const path = require("node:path");

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const appDir = path.resolve(option("--app") || path.join(__dirname, "../app"));
const { CustomGateway } = require(path.join(appDir, "vercel.js"));

const step = { action: "scroll", effect: "none", dy: 90 };
let ids = 0;
const call = (args, name = "desktop") => ({
  id: `call-${++ids}`,
  type: "function",
  function: { name, arguments: args },
});
const good = () => ({ tool_calls: [call(JSON.stringify({ steps: [step] }))] });
// The mistakes models make most often with an action list.
const mistakes = {
  "too many steps": () => ({
    tool_calls: [call(JSON.stringify({ steps: Array(9).fill(step) }))],
  }),
  "no steps": () => ({ tool_calls: [call(JSON.stringify({}))] }),
  "a place off the picture": () => ({
    tool_calls: [
      call(
        JSON.stringify({
          steps: [{ action: "click", effect: "none", x: 1400, y: 5 }],
        }),
      ),
    ],
  }),
  "broken JSON": () => ({ tool_calls: [call("{steps: [")] }),
  "two calls at once": () => ({
    tool_calls: [
      call(JSON.stringify({ steps: [step] })),
      call(JSON.stringify({ steps: [step] })),
    ],
  }),
  "steps written as text": () => ({
    content: JSON.stringify({ steps: [step] }),
  }),
  "an unknown tool": () => ({
    tool_calls: [call(JSON.stringify({ steps: [step] }), "computer")],
  }),
};

// The task: scroll three times, then say it's done. `slip` is a mistake the
// model makes at `round`; `again` makes it repeat the mistake once more.
async function run({ slip, round = 1, again = false, stronger }) {
  const bodies = [];
  const models = [];
  const actions = [];
  const answers = [];
  const errors = [];
  let frames = 0;
  let scrolls = 0;
  let slips = 0;
  const client = new CustomGateway(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "vision/model",
      stronger,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==" + "A".repeat(++frames),
      act: async (steps) => {
        actions.push(steps);
        scrolls += steps.length;
        return "Scrolled";
      },
      done: (text) => answers.push(text),
      error: (text) => errors.push(text),
    },
    async (_, init) => {
      bodies.push(init.body.length);
      models.push(JSON.parse(init.body).model);
      const n = bodies.length;
      let message;
      if (slip && scrolls === round - 1 && slips < (again ? 2 : 1)) {
        slips++;
        message = mistakes[slip]();
      } else if (scrolls < 3) message = good();
      else message = { content: "Done" };
      return Response.json({
        id: `r${n}`,
        choices: [
          {
            finish_reason: message.tool_calls ? "tool_calls" : "stop",
            message: { role: "assistant", ...message },
          },
        ],
        usage: { prompt_tokens: 0, completion_tokens: 0 },
      });
    },
  );
  await client.ask("Scroll down three times");
  return {
    finished: errors.length === 0 && answers.at(-1) === "Done" && scrolls === 3,
    requests: bodies.length,
    strongerRequests: models.filter((m) => m === stronger).length,
    wasted: bodies.length - 4,
    wrongActions: actions.filter(
      (a) => JSON.stringify(a) !== JSON.stringify([step]),
    ).length,
    sentKB: Math.round(bodies.reduce((a, b) => a + b, 0) / 102.4) / 10,
    error: errors[0] ?? null,
  };
}

const cases = [
  { name: "no mistakes" },
  ...Object.keys(mistakes).map((slip) => ({ name: slip, slip, round: 2 })),
  {
    name: "the same mistake twice in a row",
    slip: "too many steps",
    round: 2,
    again: true,
    expect: "pause",
  },
  {
    name: "the same mistake twice, with a stronger model to ask",
    slip: "too many steps",
    round: 2,
    again: true,
    stronger: "stronger/model",
  },
];

async function main(log = console.log) {
  const rows = [];
  for (const c of cases) rows.push({ case: c.name, ...(await run(c)) });
  if (args.includes("--json")) for (const r of rows) log(JSON.stringify(r));
  else
    for (const [i, r] of rows.entries()) {
      const pause = cases[i].expect === "pause";
      const ok = pause ? !r.finished && r.wrongActions === 0 : r.finished;
      log(
        `${ok ? "ok  " : "FAIL"} ${r.case}: ${
          r.finished ? "finished" : `paused (${r.error})`
        }, ${r.requests} requests, ${r.wrongActions} wrong actions`,
      );
    }
  const expected = rows.filter((_, i) => cases[i].expect !== "pause");
  const summary = {
    app: path.relative(process.cwd(), appDir) || ".",
    tasks: expected.length,
    finished: expected.filter((r) => r.finished).length,
    paused: expected.filter((r) => !r.finished).map((r) => r.case),
    wrongActions: rows.reduce((n, r) => n + r.wrongActions, 0),
    requests: expected.reduce((n, r) => n + r.requests, 0),
    fewestRequests: expected.length * 4,
    stopsAfterSecondMistake: rows
      .filter((_, i) => cases[i].expect === "pause")
      .every((r) => !r.finished && r.wrongActions === 0),
  };
  log(JSON.stringify(summary));
  return summary;
}

if (require.main === module)
  main().then((s) => {
    if (s.paused.length || s.wrongActions || !s.stopsAfterSecondMistake)
      process.exitCode = 1;
  });
module.exports = { main, run };
