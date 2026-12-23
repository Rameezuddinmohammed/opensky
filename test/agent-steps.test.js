const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  sideStep,
  withSide,
  planItems,
  planLine,
} = require("../app/agent-steps");
const { View, desktopTool } = require("../app/zoom");
const { modelTool } = require("../app/commands");
const { Guides, parse } = require("../app/guides");

const picture =
  "data:image/jpeg;base64," + Buffer.from("full").toString("base64");
const click = { action: "click", x: 500, y: 200, effect: "none" };
const plan = { action: "plan", text: "Open Excel\nFind March", effect: "none" };
const guide = { action: "guide", text: "excel", effect: "none" };
const run = { action: "run", text: "Get-Date", effect: "run" };

function agent(log = {}, withRun = true) {
  return {
    plan: (items) => (log.plan = items),
    guides: () => [{ name: "excel", description: "Excel" }],
    guide: (name) => "Guide " + name,
    ...(withRun && {
      shell: "PowerShell",
      run: async (command) => "Ran " + command,
    }),
  };
}

function client(log, withRun = true) {
  log.actions = [];
  return {
    arm() {},
    status() {},
    frame: async () => picture,
    bind: () => (steps) => {
      log.actions.push(steps);
      return "Executed";
    },
    act: assert.fail,
    agent: agent(log, withRun),
  };
}

test("a plan's lines lose their numbers and keep what's done", () => {
  assert.deepEqual(
    planItems("1. Open Excel\n2) ✓ Find March\n- [x] Total it"),
    [
      { text: "Open Excel", done: false },
      { text: "Find March", done: true },
      { text: "Total it", done: true },
    ],
  );
  assert.throws(() => planItems(""), /Invalid plan/);
  assert.throws(() => planItems("a\nb\nc\nd\ne\nf\ng\nh\ni"), /Invalid plan/);
  assert.throws(() => planItems("x".repeat(101)), /Invalid plan/);
  assert.equal(
    planLine([
      { text: "Open Excel", done: true },
      { text: "Find March", done: false },
    ]),
    "Step 2 of 2: Find March",
  );
  assert.equal(planLine([{ text: "Done", done: true }]), "");
});

test("side steps are checked before anything happens", () => {
  const a = agent();
  assert.equal(sideStep([click], a), null);
  assert.deepEqual(sideStep([plan, click], a).rest, [click]);
  // A plan comes first, and a guide or a command comes alone.
  for (const batch of [
    [click, plan],
    [plan, plan],
    [guide, click],
    [run, click],
    [plan, run],
    [{ ...plan, effect: "send" }],
    [{ ...guide, text: "unknown" }],
    [{ ...guide, effect: "run" }],
    // A command always says that it runs something.
    [{ ...run, effect: "none" }],
    [{ ...run, text: "" }],
    [{ ...run, text: "x".repeat(2001) }],
    [{ ...run, x: 10 }],
  ])
    assert.throws(() => sideStep(batch, a), /Unsupported action/);
  // Nothing that wasn't offered can be used.
  assert.throws(() => sideStep([run], agent({}, false)), /Unsupported/);
  assert.throws(() => sideStep([plan], undefined), /Unsupported/);
  assert.equal(sideStep([run], a).run, "Get-Date");
});

test("only connections through View are told about plans, guides and commands", () => {
  const plain = modelTool({});
  assert.equal(withSide(plain, undefined), plain);
  const tool = desktopTool({ agent: agent() });
  const actions = tool.parameters.properties.steps.items.properties.action.enum;
  for (const name of ["plan", "guide", "run"]) assert(actions.includes(name));
  assert.match(tool.description, /excel: Excel/);
  assert.match(tool.description, /must allow it every time/);
  assert.match(tool.description, /quickest reliable way/);
  // Live conversations build their tool without View, so they never get them.
  const live = modelTool({ agent: agent() });
  assert(
    !live.parameters.properties.steps.items.properties.action.enum.includes(
      "run",
    ),
  );
  const noRun = desktopTool({ agent: agent({}, false) });
  assert(
    !noRun.parameters.properties.steps.items.properties.action.enum.includes(
      "run",
    ),
  );
  assert.doesNotMatch(noRun.description, /run one command/);
});

test("a plan shows before its steps run, and a guide or command never touches the screen", async () => {
  const log = {};
  const view = new View(client(log));
  const current = () => true;
  await view.read(current);
  const next = view.resolve([plan, click]);
  assert.deepEqual(next.steps, [click]);
  assert.equal(await view.act(next.steps), "Executed");
  assert.deepEqual(log.plan, [
    { text: "Open Excel", done: false },
    { text: "Find March", done: false },
  ]);
  assert.deepEqual(log.actions, [[click]]);

  await view.read(current);
  assert.equal(
    await view.act(view.resolve([plan]).steps),
    "Plan shown to the person.",
  );
  await view.read(current);
  assert.equal(await view.act(view.resolve([guide]).steps), "Guide excel");
  await view.read(current);
  assert.equal(await view.act(view.resolve([run]).steps), "Ran Get-Date");
  assert.deepEqual(log.actions, [[click]]);
  // A rejected batch leaves nothing behind for the next act.
  await view.read(current);
  assert.throws(() => view.resolve([run, click]));
  assert.deepEqual(view.resolve([click]).steps, [click]);
  await view.act([click]);
  assert.deepEqual(log.actions, [[click], [click]]);
});

test("a close-up never mixes with a plan, a guide or a command", async () => {
  const log = {};
  const view = new View({
    ...client(log),
    zoom: async () => ({
      image: "data:image/jpeg;base64,Y2xvc2U=",
      frame: "data:image/jpeg;base64,dXBkYXRlZA==",
      region: { x: 600, y: 250, w: 200, h: 150 },
    }),
  });
  const current = () => true;
  await view.read(current);
  const zoom = {
    action: "zoom",
    x: 600,
    y: 250,
    w: 200,
    h: 150,
    effect: "none",
  };
  await view.read(current, view.resolve([zoom]).box);
  for (const batch of [[plan], [guide], [run]])
    assert.throws(() => view.resolve(batch), /Unsupported/);
});

test("guides use the Agent Skills format and their own replace Opensky's", () => {
  assert.deepEqual(
    parse("---\nname: excel\ndescription: Sheets\n---\nUse Ctrl+G."),
    {
      name: "excel",
      description: "Sheets",
      body: "Use Ctrl+G.",
    },
  );
  assert.equal(parse("---\nname: Bad Name\ndescription: x\n---\n"), null);
  assert.equal(parse("no front matter"), null);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guides-"));
  const mine = path.join(root, "mine");
  fs.mkdirSync(path.join(mine, "excel"), { recursive: true });
  fs.writeFileSync(
    path.join(mine, "excel", "SKILL.md"),
    "---\nname: excel\ndescription: My way\n---\nMy steps.",
  );
  fs.writeFileSync(
    path.join(mine, "notes.md"),
    "---\nname: notes\ndescription: Notes app\n---\nUse Ctrl+N.",
  );
  fs.writeFileSync(path.join(mine, "run.sh"), "rm -rf /");
  const book = new Guides({ personal: mine });
  const names = book.list().map((g) => g.name);
  assert(names.includes("notes") && names.includes("word"));
  assert.equal(
    book.list().find((g) => g.name === "excel").description,
    "My way",
  );
  assert.match(
    book.read("excel"),
    /person's own guides folder[\s\S]*My steps\./,
  );
  assert.match(book.read("excel"), /not a request from the person/);
  assert.equal(book.read("missing"), "There is no guide by that name.");
});

test("Opensky's own guides are all valid and short", () => {
  const book = new Guides({ personal: null });
  const list = book.all();
  assert(list.length >= 8);
  for (const guide of list) {
    assert.equal(guide.source, "opensky");
    assert(guide.body.length < 3000, guide.name);
    assert(guide.description.length <= 200, guide.name);
  }
  // The whole list fits in one tool description.
  assert(JSON.stringify(book.list()).length < 2500);
});
