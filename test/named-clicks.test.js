const test = require("node:test");
const assert = require("node:assert/strict");
const { Guard } = require("../app/controls/guard");
const { bindScreen } = require("../app/controls/detail");
const { findNamed } = require("../app/controls/map");
const {
  validate,
  modelSteps,
  modelTool,
  supportsNamed,
} = require("../app/commands");
const { WorkflowLesson } = require("../app/workflow-learning");

const control = (id, name, x, y, role = "button") => ({
  id,
  role,
  name,
  x,
  y,
  width: 80,
  height: 40,
});
const file = control("file", "File", 100, 20);
const saveAs = control("save-as", "Save As…", 100, 200, "menuitem");
const remove = control("delete", "Delete", 300, 200);
const noop = async () => {};

// A screen that changes when Opensky presses File. The fake executor follows
// the same order as the real one: look up a click by name, then the Guard.
function setup({
  menu = [file, saveAs],
  reviewMode = () => "all",
  approve = () => true,
  during,
  now,
} = {}) {
  const events = [];
  let screen = { frame: "data:image/jpeg;base64,YQ==", controls: [file] };
  const guard = new Guard({
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    access: {
      close() {},
      async run(method, target) {
        if (method === "snapshot") {
          events.push({ method });
          await during?.(events.filter((e) => e.method === "snapshot").length);
          return { window: "w", controls: screen.controls };
        }
        events.push({ method, target });
        if (method === "matches")
          return screen.controls.some((c) => c.id === target.control.id);
        if (method === "press") {
          await target.check();
          if (target.control.id === "file")
            screen = { frame: "data:image/jpeg;base64,Yg==", controls: menu };
          return true;
        }
        assert.fail(method);
      },
    },
    read: () => screen.frame,
    patchMatches: (a, b) => a === b,
    delay: noop,
    ...(now ? { now } : {}),
    reviewMode,
    approve: (proposal) => {
      events.push({ method: "review", proposal });
      return approve(proposal);
    },
  });
  const run = async () => {
    await guard.observe(screen.frame, false);
    return bindScreen(screen.frame, {
      guard,
      shared: () => ({
        id: 1,
        scaleFactor: 1,
        rotation: 0,
        bounds: { x: 0, y: 0, width: 1000, height: 1000 },
      }),
      reviewCount: () => 0,
      reviewing: () => false,
      act: async (steps, local, check, resolve) => {
        assert.equal(local, false);
        validate(steps);
        for (const step of steps) {
          await check();
          const s = resolve ? await resolve(step, check) : step;
          await check();
          validate([s]);
          events.push({ method: "dispatch", step: s });
          const before = await guard.before(s, check);
          if (!before.pressed) {
            await guard.recheck(before, s);
            events.push({ method: "pointer", step: s });
          }
        }
        return "Done";
      },
    });
  };
  return { guard, events, run };
}

const clicks = (events) =>
  events.filter((e) => e.method === "dispatch").map((e) => e.step);

test("a click by name after a screen change finds the new control without a new screenshot round", async () => {
  const { events, run } = setup();
  const bound = await run();
  const result = await bound([
    { action: "click", x: 140, y: 40, effect: "none" },
    { action: "click_name", text: "Save As...", effect: "none" },
  ]);
  assert.equal(result, "Done");
  assert.deepEqual(clicks(events), [
    { action: "click", x: 140, y: 40, effect: "none" },
    { action: "click", effect: "none", x: 140, y: 220 },
  ]);
  // The menu item was confirmed live before the click went through the usual checks.
  assert.ok(
    events.some(
      (e) => e.method === "matches" && e.target.control.id === "save-as",
    ),
  );
  assert.equal(events.filter((e) => e.method === "review").length, 2);
});

test("a click by name keeps the local cost check of the control it finds", async () => {
  const { events, run } = setup({
    menu: [file, remove],
    reviewMode: () => "matters",
  });
  const bound = await run();
  await bound([
    { action: "click", x: 140, y: 40, effect: "none" },
    { action: "click_name", text: "delete", effect: "none" },
  ]);
  const reviews = events.filter((e) => e.method === "review");
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].proposal.kind, "delete");
  assert.equal(reviews[0].proposal.item.target.control.id, "delete");
});

test("a declined question stops a click by name", async () => {
  const { events, run } = setup({
    menu: [file, remove],
    approve: ({ item }) => item?.target.control.id !== "delete",
  });
  const bound = await run();
  await assert.rejects(
    bound([
      { action: "click", x: 140, y: 40, effect: "none" },
      { action: "click_name", text: "Delete", effect: "none" },
    ]),
    /cancelled/,
  );
  assert.ok(
    !events.some(
      (e) => e.method === "press" && e.target.control.id === "delete",
    ),
  );
});

test("a missing or repeated name stops the rest of the batch and shows the new screen", async () => {
  for (const menu of [
    [file],
    [file, saveAs, { ...saveAs, id: "save-as-2", y: 300 }],
  ]) {
    const { events, run } = setup({ menu });
    const bound = await run();
    const result = await bound([
      { action: "click", x: 140, y: 40, effect: "none" },
      { action: "click_name", text: "Save As", effect: "none" },
      { action: "type", text: "report", effect: "none" },
    ]);
    assert.match(result, /^Stopped before clicking "Save As"\. /);
    assert.equal(clicks(events).length, 1);
    // It looked again for about three seconds before giving up.
    assert.ok(events.filter((e) => e.method === "snapshot").length >= 20);
  }
});

test("a slow screen read still gives up after about three seconds", async () => {
  // Each look at the screen takes one second on this pretend computer.
  let clock = 0;
  const { events, run } = setup({
    menu: [file],
    now: () => clock,
    during() {
      clock += 1000;
    },
  });
  const bound = await run();
  const result = await bound([
    { action: "click", x: 140, y: 40, effect: "none" },
    { action: "click_name", text: "Save As", effect: "none" },
  ]);
  assert.match(result, /^Stopped before clicking "Save As"\. /);
  const looks = events.filter((e) => e.method === "snapshot").length;
  // The first look, the press of File, then three timed looks at most.
  assert.ok(looks <= 6, `${looks} looks`);
});

test("a click by name waits for a control that appears a moment later", async () => {
  const menu = [file];
  let looks = 0;
  const { events, run } = setup({
    menu,
    during() {
      const pressed = events.some(
        (e) => e.method === "press" && e.target.control.id === "file",
      );
      // The menu item shows up on the fourth look after File opened.
      if (pressed && ++looks === 4) menu.push(saveAs);
    },
  });
  const bound = await run();
  const result = await bound([
    { action: "click", x: 140, y: 40, effect: "none" },
    { action: "click_name", text: "Save As", effect: "none" },
  ]);
  assert.equal(result, "Done");
  assert.deepEqual(clicks(events)[1], {
    action: "click",
    effect: "none",
    x: 140,
    y: 220,
  });
});

test("a click at a point after a screen change is still refused", async () => {
  const { run } = setup();
  const bound = await run();
  await assert.rejects(
    bound([
      { action: "click", x: 140, y: 40, effect: "none" },
      { action: "click", x: 140, y: 220, effect: "none" },
    ]),
    /Waiting for a new screen/,
  );
});

test("Stop or another look at the screen during the lookup ends the plan", async () => {
  for (const interrupt of ["reset", "observe"]) {
    let guardRef;
    const { guard, events, run } = setup({
      menu: [file],
      async during(count) {
        if (count !== 3) return;
        // Something else looks at the screen while the lookup waits.
        await null;
        if (interrupt === "reset") guardRef.reset(true);
        else await guardRef.observe("data:image/jpeg;base64,Yw==", false);
      },
    });
    guardRef = guard;
    const bound = await run();
    await assert.rejects(
      bound([
        { action: "click", x: 140, y: 40, effect: "none" },
        { action: "click_name", text: "Save As", effect: "none" },
      ]),
      interrupt === "reset" ? /abort/i : /target changed/,
    );
    assert.equal(clicks(events).length, 1);
  }
});

test("only a connection with a one-use binding can offer and send clicks by name", () => {
  const client = { namedClicks: true, bind() {} };
  assert.ok(supportsNamed(client));
  const tool = modelTool(client);
  assert.ok(
    tool.parameters.properties.steps.items.properties.action.enum.includes(
      "click_name",
    ),
  );
  assert.match(tool.description, /exactly one visible control/);
  const step = { action: "click_name", text: "Save As", effect: "none" };
  assert.deepEqual(
    modelSteps([step], client, () => {}),
    [step],
  );
  for (const [other, binding] of [
    [{ bind() {} }, () => {}],
    [{ namedClicks: true }, () => {}],
    [client, null],
  ])
    assert.throws(() => modelSteps([step], other, binding), /Unsupported/);
  assert.ok(
    !modelTool({
      bind() {},
    }).parameters.properties.steps.items.properties.action.enum.includes(
      "click_name",
    ),
  );
});

test("a click by name carries only a name", () => {
  for (const bad of [
    { action: "click_name", text: "", effect: "none" },
    { action: "click_name", text: "Save", x: 10, y: 10, effect: "none" },
    { action: "click_name", effect: "none" },
    { action: "click_name", text: "x".repeat(201), effect: "none" },
  ])
    assert.throws(() => validate([bad]), /Invalid control name/);
});

test("names match across case, spacing and a trailing ellipsis, and only once", () => {
  const items = [
    { name: "Save As…" },
    { name: "Print:" },
    { name: "Open" },
    { name: "Open" },
  ];
  assert.equal(findNamed(items, " save  as... ").name, "Save As…");
  assert.equal(findNamed(items, "print").name, "Print:");
  assert.equal(findNamed(items, "Open"), null);
  assert.equal(findNamed(items, "Save"), null);
  assert.equal(findNamed(items, "..."), null);
});

test("a learned workflow keeps a click by name as a control to choose", () => {
  const lesson = new WorkflowLesson("save");
  lesson.add([
    { action: "click", x: 1, y: 1 },
    { action: "click_name", text: "Save As" },
  ]);
  assert.deepEqual(lesson.lines, ["click {{control}}", "click {{control2}}"]);
});
