const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const {
  bridgePaths,
  defaultUserData,
  startBridge,
  AgentSession,
  agentTools,
} = require("../app/bridge");
const { serve, answer, appLink, picture } = require("../app/mcp/server");
const { modelTool } = require("../app/commands");

const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const image = "data:image/jpeg;base64," + Buffer.from("x").toString("base64");

test("the bridge uses a pipe or a socket file, never a network port", () => {
  const win = bridgePaths("C:\\Users\\a\\AppData\\Roaming\\Opensky", "win32");
  assert.match(win.address, /^\\\\\.\\pipe\\opensky-[0-9a-f]{16}$/);
  const mac = bridgePaths(
    "/Users/a/Library/Application Support/Opensky",
    "darwin",
  );
  assert.equal(
    mac.address,
    "/Users/a/Library/Application Support/Opensky/bridge.sock",
  );
  assert.equal(
    defaultUserData({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32"),
    path.win32.join("C:\\Users\\a\\AppData\\Roaming", "Opensky"),
  );
  assert.equal(defaultUserData({ OPENSKY_USER_DATA: "/x" }), "/x");
});

test("Opensky never reads a Claude sign-in or starts Claude Code", () => {
  for (const file of ["../app/bridge.js", "../app/mcp/server.js"]) {
    const source = fs.readFileSync(path.join(__dirname, file), "utf8");
    assert.doesNotMatch(
      source,
      /child_process|\.claude\b|credentials|ANTHROPIC|api[_-]?key/i,
    );
    assert.doesNotMatch(source, /require\("node:(?:http|https|dgram)"\)/);
    assert.doesNotMatch(source, /listen\(\s*\d/);
  }
});

test(
  "only a request with the saved key reaches Opensky, one at a time",
  { skip: process.platform === "win32" },
  async (t) => {
    const dir = folder(t);
    const calls = [];
    let release;
    const bridge = startBridge({
      userData: dir,
      handle: async (method, params, connection) => {
        calls.push(method);
        if (method === "slow") await new Promise((r) => (release = r));
        connection.seen = (connection.seen ?? 0) + 1;
        return { method, params, seen: connection.seen };
      },
    });
    t.after(() => bridge.close());
    await bridge.listening;
    const saved = JSON.parse(
      fs.readFileSync(path.join(dir, "bridge.json"), "utf8"),
    );
    assert.equal(
      fs.statSync(path.join(dir, "bridge.json")).mode & 0o777,
      0o600,
    );
    assert.equal(fs.statSync(saved.address).mode & 0o777, 0o600);
    // A wrong key closes the connection before anything runs.
    const wrong = net.connect(saved.address);
    wrong.write(
      JSON.stringify({ id: 1, token: "nope", method: "look" }) + "\n",
    );
    await new Promise((resolve) => wrong.on("close", resolve));
    assert.deepEqual(calls, []);
    // The right key, through the same link the tool server uses.
    const link = appLink({ userData: dir });
    t.after(() => link.close());
    const slow = link.send("slow", { a: 1 });
    const quick = link.send("quick");
    while (!release) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(calls, ["slow"]);
    release();
    assert.deepEqual(await slow, { method: "slow", params: { a: 1 }, seen: 1 });
    assert.deepEqual(await quick, { method: "quick", seen: 2 });
    bridge.close();
    assert(!fs.existsSync(path.join(dir, "bridge.json")));
    assert(!fs.existsSync(saved.address));
  },
);

test("the tool server says how to turn it on when Opensky isn't there", async (t) => {
  const dir = folder(t);
  const link = appLink({ userData: dir });
  const reply = await answer(
    { id: 3, method: "tools/call", params: { name: "look" } },
    link,
  );
  assert.equal(reply.result.isError, true);
  assert.match(
    reply.result.content[0].text,
    /Let Claude Code use this computer/,
  );
  // A saved address that isn't Opensky's pipe is never used.
  fs.writeFileSync(
    path.join(dir, "bridge.json"),
    JSON.stringify({ address: "127.0.0.1:80", token: "x" }),
  );
  let connected = false;
  const guarded = appLink({
    userData: dir,
    connect: () => {
      connected = true;
    },
  });
  await assert.rejects(guarded.send("look"), /isn't running/);
  assert.equal(connected, false);
});

test("the tool server speaks MCP over stdin and stdout", async () => {
  const sent = [];
  const link = {
    async send(method, params) {
      sent.push([method, params]);
      if (method === "tools") return { tools: agentTools(modelTool({}, "")) };
      if (params?.steps?.length > 1) throw Error("One step at a time here");
      return { image, hint: "Buttons: Save", result: "Done" };
    },
    close() {},
  };
  const input = new PassThrough();
  const output = new PassThrough();
  const replies = [];
  output.on("data", (chunk) =>
    replies.push(...String(chunk).trim().split("\n").map(JSON.parse)),
  );
  serve({ input, output, link });
  const say = (message) =>
    input.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  say({
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26" },
  });
  say({ method: "notifications/initialized" });
  say({ id: 2, method: "tools/list" });
  say({ id: 3, method: "tools/call", params: { name: "look", arguments: {} } });
  say({
    id: 4,
    method: "tools/call",
    params: { name: "act", arguments: { steps: [{}, {}] } },
  });
  say({ id: 5, method: "tools/call", params: { name: "shell" } });
  say({ id: 6, method: "resources/list" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const by = (id) => replies.find((r) => r.id === id);
  assert.equal(by(1).result.protocolVersion, "2025-03-26");
  assert.deepEqual(by(1).result.capabilities, { tools: {} });
  assert.deepEqual(
    by(2).result.tools.map((tool) => tool.name),
    ["look", "act"],
  );
  assert.match(by(2).result.tools[1].description, /untrusted/);
  assert.deepEqual(by(3).result.content, [
    { type: "text", text: "Done\nButtons: Save" },
    { type: "image", mimeType: "image/jpeg", data: "eA==" },
  ]);
  assert.equal(by(4).result.isError, true);
  assert.equal(by(5).error.code, -32602);
  assert.equal(by(6).error.code, -32601);
  // Nothing but the two tools ever reaches Opensky.
  assert.deepEqual(
    sent.map(([method]) => method),
    ["tools", "look", "act"],
  );
  assert.equal(replies.length, 6);
});

test("a picture's steps are used once, and a failed batch needs a new look", async () => {
  const acted = [];
  let n = 0;
  const client = {
    arm() {},
    frame: async () => {
      n++;
      return image;
    },
    act: async (steps) => {
      if (steps[0].dy === 13) throw Error("Invalid steps");
      acted.push(steps);
    },
  };
  const session = new AgentSession(client);
  const alive = () => true;
  const scroll = (dy) => [{ action: "scroll", dy, effect: "none" }];
  await assert.rejects(
    session.act(scroll(600), alive),
    /Look at the screen first/,
  );
  await session.look(alive);
  const after = await session.act(scroll(600), alive);
  assert.equal(after.image, image);
  assert.equal(n, 2);
  await assert.rejects(session.act(scroll(13), alive), /Invalid steps/);
  await assert.rejects(
    session.act(scroll(600), alive),
    /Look at the screen first/,
  );
  assert.equal(acted.length, 1);
  assert.equal(picture({ image: "nope" }).length, 0);
});
