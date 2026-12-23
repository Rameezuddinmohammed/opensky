const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const {
  Antigravity,
  Acp,
  findAgy,
  checkAgy,
  permission,
} = require("../app/antigravity");
const { defaults, saveConfig } = require("../app/providers");

const fake = path.join(__dirname, "fixtures", "fake-agy.js");
// Runs the stand-in agy with Node, the way Opensky would run the real one.
const start =
  (env = {}) =>
  (command, args, options) =>
    spawn(process.execPath, [fake, ...args], {
      ...options,
      shell: false,
      env: { ...process.env, ...env },
    });

test("finds agy only where the person installed it, and never downloads it", () => {
  const files = new Set(["/opt/agy/agy", "/usr/bin/agy", "C:\\Tools\\agy.cmd"]);
  const exists = (file) => files.has(file);
  assert.equal(
    findAgy({
      env: { OPENSKY_AGY: "/opt/agy/agy", PATH: "/usr/bin" },
      platform: "linux",
      exists,
    }),
    "/opt/agy/agy",
  );
  assert.equal(
    findAgy({
      env: { OPENSKY_AGY: "agy", PATH: "relative:/usr/bin" },
      platform: "linux",
      exists,
    }),
    "/usr/bin/agy",
  );
  assert.equal(
    findAgy({
      env: { Path: "C:\\Windows;C:\\Tools" },
      platform: "win32",
      exists,
    }),
    "C:\\Tools\\agy.cmd",
  );
  assert.equal(
    findAgy({ env: { PATH: "/bin" }, platform: "linux", exists }),
    "",
  );
});

test("lets agy use only Opensky's own tools", () => {
  const options = [
    { optionId: "yes", kind: "allow_once" },
    { optionId: "always", kind: "allow_always" },
    { optionId: "no", kind: "reject_once" },
  ];
  assert.deepEqual(
    permission({ toolCall: { title: "opensky: act" }, options }).outcome,
    { outcome: "selected", optionId: "yes" },
  );
  assert.equal(
    permission({ toolCall: { title: "mcp_opensky_look" }, options }).outcome
      .optionId,
    "yes",
  );
  assert.equal(
    permission({ toolCall: { title: "notopensky_shell" }, options }).outcome
      .optionId,
    "no",
  );
  assert.equal(
    permission({
      toolCall: { title: "Run shell: echo opensky look", kind: "execute" },
      options,
    }).outcome.optionId,
    "no",
  );
  assert.deepEqual(
    permission({ toolCall: { title: "Run shell command" }, options }).outcome,
    { outcome: "selected", optionId: "no" },
  );
  // Never allowed for good, and nothing to pick means no.
  assert.deepEqual(
    permission({ toolCall: { title: "opensky: look" }, options: [options[1]] })
      .outcome,
    { outcome: "cancelled" },
  );
  assert.deepEqual(permission({}).outcome, { outcome: "cancelled" });
});

test("setup's check signs in through agy itself and closes it", async () => {
  assert.equal(
    await checkAgy({
      command: "/x/agy",
      start: start({ FAKE_AGY_SIGNIN: "1" }),
    }),
    true,
  );
  await assert.rejects(
    checkAgy({ command: "" }),
    /Install Google’s Antigravity CLI/,
  );
});

test("talks the agent client protocol over standard input and output", async () => {
  const acp = new Acp("/x/agy", { start: start() });
  const hello = await acp.request("initialize", { protocolVersion: 1 });
  assert.equal(hello.protocolVersion, 1);
  const updates = [];
  acp.onUpdate = (params) => updates.push(params.update.content.text);
  await acp.request("session/new", { cwd: "/", mcpServers: [] });
  const result = await acp.request("session/prompt", {
    sessionId: "s1",
    prompt: [{ type: "text", text: "hi" }],
  });
  assert.equal(result.stopReason, "end_turn");
  assert.deepEqual(updates, ["Hi"]);
  await assert.rejects(acp.request("nothing"), /Method not found/);
  acp.close();
  await assert.rejects(acp.request("initialize"), /stopped/);
});

test("a missing agy says how to fix it", async () => {
  const acp = new Acp(path.join(os.tmpdir(), "no-such-agy-" + process.pid));
  await assert.rejects(acp.request("initialize", {}), /isn’t installed/);
});

test("saves as a connection with no key, using agy's own model choice", () => {
  const config = saveConfig(
    {},
    { provider: "antigravity", model: defaults.antigravity, preferences: "" },
    { isEncryptionAvailable: () => true },
    {},
  );
  assert.equal(config.provider, "antigravity");
  assert.throws(() =>
    saveConfig(
      {},
      { provider: "antigravity", model: "gemini-pro", preferences: "" },
      {},
      {},
    ),
  );
});

// An agy in memory: each test says what it does when asked to answer.
function harness({ answer, images = true } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-agy-"));
  const made = [];
  class FakeAcp {
    constructor() {
      this.sent = [];
      this.notes = [];
      made.push(this);
    }
    async request(method, params) {
      this.sent.push([method, params]);
      if (method === "initialize")
        return {
          agentCapabilities: { promptCapabilities: { image: images } },
          authMethods: [],
        };
      if (method === "session/new") return { sessionId: "s1" };
      if (method === "session/prompt") return answer(this, params);
      throw Error("unexpected " + method);
    }
    notify(method, params) {
      this.notes.push([method, params]);
    }
    say(text) {
      this.onUpdate({
        sessionId: "s1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text },
        },
      });
    }
    close() {
      this.closed = true;
    }
  }
  const looks = [];
  class FakeSession {
    async look() {
      looks.push("look");
      return { image: "data:image/jpeg;base64,AA==", hint: "a hint" };
    }
    async act(steps) {
      if (steps === "pause") throw Error("Paused. Check this step.");
      return { image: "data:image/jpeg;base64,AB==", result: "Done" };
    }
  }
  const seen = { done: [], error: [] };
  const client = new Antigravity(
    "",
    {
      preferences: "",
      userData,
      arm() {},
      cancel() {},
      status() {},
      done: (text) => seen.done.push(text),
      error: (text) => seen.error.push(text),
    },
    {
      command: "/x/agy",
      Acp: FakeAcp,
      AgentSession: FakeSession,
      cwd: userData,
    },
  );
  return { client, made, looks, seen, userData };
}

test("agy answers with a picture of the screen and Opensky's two tools", async () => {
  const { client, made, looks, seen } = harness({
    answer: async (acp, params) => {
      const look = await client.tool("look");
      assert.equal(look.image, "data:image/jpeg;base64,AA==");
      const act = await client.tool("act", { steps: [] });
      assert.equal(act.result, "Done");
      acp.say("Opened ");
      acp.say("Notes.");
      return { stopReason: "end_turn" };
    },
  });
  await client.ask("open notes");
  assert.deepEqual(seen, { done: ["Opened Notes."], error: [] });
  const acp = made[0];
  const opened = acp.sent.find(([m]) => m === "session/new")[1];
  assert.equal(opened.mcpServers[0].name, "opensky");
  assert.deepEqual(opened.mcpServers[0].env.slice(1), [
    { name: "OPENSKY_LINK", value: "antigravity" },
    { name: "OPENSKY_USER_DATA", value: client.userData },
  ]);
  const prompt = acp.sent.find(([m]) => m === "session/prompt")[1].prompt;
  assert.match(prompt[0].text, /open notes/);
  assert.match(prompt[0].text, /Use only the opensky tools/);
  assert.deepEqual(prompt[1], {
    type: "image",
    mimeType: "image/jpeg",
    data: "AA==",
  });
  assert.equal(looks.length, 2);
  // Nothing runs between requests, and nothing in the background.
  await assert.rejects(client.tool("look"), /No request is running/);
  assert.equal(client.ponder, undefined);
  client.close();
  assert.equal(acp.closed, true);
});

test("a step the checks pause stops agy's turn and leaves it to the person", async () => {
  const { client, made, seen } = harness({
    answer: async () => {
      await assert.rejects(
        client.tool("act", { steps: "pause" }),
        /stopped Opensky/,
      );
      return { stopReason: "cancelled" };
    },
  });
  await client.ask("delete the file");
  assert.deepEqual(seen.error, ["Paused. Check this step."]);
  assert.deepEqual(made[0].notes, [["session/cancel", { sessionId: "s1" }]]);
});

test("stop cancels agy's turn and its tools stop working", async () => {
  let release;
  const { client, made, seen } = harness({
    answer: () => new Promise((resolve) => (release = resolve)),
  });
  const asking = client.ask("long task");
  while (!release) await new Promise((r) => setImmediate(r));
  client.interrupt();
  await assert.rejects(
    client.tool("look"),
    /No request is running|stopped Opensky/,
  );
  release({ stopReason: "cancelled" });
  await asking;
  assert.deepEqual(made[0].notes, [["session/cancel", { sessionId: "s1" }]]);
  assert.deepEqual(seen, { done: [], error: [] });
  client.close();
});

test("a refusal or an agy without pictures still ends plainly", async () => {
  const { client, made, seen } = harness({
    images: false,
    answer: async () => ({ stopReason: "refusal" }),
  });
  await client.ask("something");
  assert.deepEqual(seen.error, ["Antigravity wouldn’t do this request."]);
  const prompt = made[0].sent.find(([m]) => m === "session/prompt")[1].prompt;
  assert.equal(prompt.length, 1);
});
