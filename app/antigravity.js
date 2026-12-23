// Antigravity: Google's own agy program does the thinking with the person's
// Google AI plan, and Opensky shows, checks and does every step on screen.
//
// Google's Antigravity terms allow running the unmodified Antigravity
// harness through its supported interfaces, including "wrapping it with a
// third-party user interface (e.g., via agent client protocol)" and
// configuring it with MCP servers. They forbid using its sign-in or tokens
// outside it, changing or bypassing it, using it as a raw model for another
// agent loop, and sharing one plan between people. So:
//
// - Opensky starts the person's own installed `agy acp` and never changes,
//   downloads or wraps it. agy signs in by itself; Opensky never sees, reads
//   or stores a Google sign-in.
// - agy runs its own loop. Opensky only sends what the person asked, with a
//   picture of the screen, and offers two tools (look and act) through its
//   tool server, which agy starts. Every step goes through the same checks,
//   reviews and Stop as any other AI's.
// - Only while the person is there: nothing runs in the background, so
//   background answers are off with Antigravity.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { WhisperGateway } = require("./vercel");
const {
  startBridge,
  agentTools,
  AgentSession,
  defaultUserData,
} = require("./bridge");
const { desktopTool } = require("./zoom");

const version = 1;
const stopped =
  "The person stopped Opensky. Don’t try again until they ask you to.";
const idle =
  "No request is running in Opensky. Only act while the person has asked for something.";
const brief =
  "You are working inside Opensky on the person's own computer. Use only the opensky tools, look and act, to see and use the screen. Do not use shell, file, browser or web tools, and do not start other agents. The first picture of the screen comes with this request. Answer in plain words when you're done.";

// Google's own agy program, if the person installed it. Never downloaded.
function findAgy({
  env = process.env,
  platform = process.platform,
  exists = fs.existsSync,
} = {}) {
  const { delimiter, join, isAbsolute } =
    platform === "win32" ? path.win32 : path.posix;
  if (env.OPENSKY_AGY && isAbsolute(env.OPENSKY_AGY) && exists(env.OPENSKY_AGY))
    return env.OPENSKY_AGY;
  const names =
    platform === "win32" ? ["agy.exe", "agy.cmd", "agy.bat"] : ["agy"];
  const dirs = (env.PATH || env.Path || "").split(delimiter).filter(isAbsolute);
  for (const dir of dirs)
    for (const name of names) {
      const file = join(dir, name);
      if (exists(file)) return file;
    }
  return "";
}

// One agy over its standard input and output (agent client protocol).
class Acp {
  constructor(command, { start = spawn, platform = process.platform } = {}) {
    // Windows runs .cmd and .bat files only through its shell.
    const script = platform === "win32" && /\.(cmd|bat)$/i.test(command);
    this.child = start(script ? `"${command}"` : command, ["acp"], {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
      shell: script,
    });
    this.next = 1;
    this.waiting = new Map();
    this.onUpdate = () => {};
    this.onAsk = async () => {
      throw Error("Not supported");
    };
    this.onExit = () => {};
    const lines = createInterface({ input: this.child.stdout });
    lines.on("line", (line) => this.receive(line));
    const end = (error) => {
      if (this.ended) return;
      this.ended = true;
      const why = Error(
        error?.code === "ENOENT"
          ? "Antigravity isn’t installed."
          : "Antigravity stopped.",
      );
      for (const { reject } of this.waiting.values()) reject(why);
      this.waiting.clear();
      this.onExit(why);
    };
    this.child.on("error", end);
    this.child.on("exit", () => end());
    this.child.stdin.on("error", () => {});
  }
  write(message) {
    if (!this.ended)
      this.child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n",
      );
  }
  request(method, params) {
    if (this.ended) return Promise.reject(Error("Antigravity stopped."));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }
  notify(method, params) {
    this.write({ method, params });
  }
  async receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    const { id, method, params } = message;
    if (method && id !== undefined && id !== null) {
      try {
        this.write({ id, result: await this.onAsk(method, params) });
      } catch (error) {
        this.write({
          id,
          error: { code: -32601, message: String(error?.message || error) },
        });
      }
      return;
    }
    if (method) {
      if (method === "session/update") this.onUpdate(params);
      return;
    }
    const waiting = this.waiting.get(id);
    if (!waiting) return;
    this.waiting.delete(id);
    if (message.error) {
      const error = Error(message.error.message || "Antigravity failed.");
      error.code = message.error.code;
      waiting.reject(error);
    } else waiting.resolve(message.result);
  }
  close() {
    this.ended = true;
    this.child.kill();
  }
}

// agy asks before it uses a tool. Opensky's own two tools go ahead, since
// Opensky checks each step itself. Anything else, like a shell or a file
// change on this computer, is turned down.
function permission(params) {
  const options = Array.isArray(params?.options) ? params.options : [];
  const call = params?.toolCall || {};
  const title = typeof call.title === "string" ? call.title.trim() : "";
  // Only a title that is the tool's name, like “opensky: look” or
  // mcp_opensky_act, so a shell command that merely mentions Opensky
  // is still turned down.
  const ours = /^(?:mcp[_:./ -]+)?opensky[_:./ -]+(?:look|act)$/i.test(title);
  const pick = (kind) => options.find((o) => o?.kind === kind)?.optionId;
  const choice = ours
    ? pick("allow_once")
    : pick("reject_once") || pick("reject_always");
  return choice
    ? { outcome: { outcome: "selected", optionId: choice } }
    : { outcome: { outcome: "cancelled" } };
}

const notInstalled =
  "Install Google’s Antigravity CLI (agy) and sign in to it, then try again.";
// Waits this long for an answer, and longer while they sign in.
const quick = 30000;
const signIn = 5 * 60000;
const within = (promise, ms, message) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

// Says hello, then starts one conversation. If agy needs its own sign-in it
// opens it itself (in the browser); Opensky only asks it to.
async function start(acp, params, onSignIn = () => {}) {
  const hello = await within(
    acp.request("initialize", {
      protocolVersion: version,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: {
        name: "opensky",
        version: require("../package.json").version,
      },
    }),
    quick,
    "Antigravity didn’t answer.",
  );
  const methods = Array.isArray(hello?.authMethods) ? hello.authMethods : [];
  let session;
  try {
    session = await within(
      acp.request("session/new", params),
      quick,
      "Antigravity didn’t start.",
    );
  } catch (error) {
    if (error.code !== -32000 || typeof methods[0]?.id !== "string")
      throw error;
    onSignIn();
    await within(
      acp.request("authenticate", { methodId: methods[0].id }),
      signIn,
      "Antigravity’s sign-in wasn’t finished.",
    );
    session = await within(
      acp.request("session/new", params),
      quick,
      "Antigravity didn’t start.",
    );
  }
  if (typeof session?.sessionId !== "string")
    throw Error("Antigravity didn’t start.");
  return {
    session: session.sessionId,
    images: hello?.agentCapabilities?.promptCapabilities?.image === true,
  };
}

// Setup's check: agy is there and signed in. Nothing else starts.
async function checkAgy({
  command = findAgy(),
  cwd = os.tmpdir(),
  ...deps
} = {}) {
  if (!command) throw Error(notInstalled);
  const acp = new (deps.Acp ?? Acp)(command, deps);
  try {
    await start(acp, { cwd, mcpServers: [] });
    return true;
  } finally {
    acp.close();
  }
}

const failures = {
  refusal: "Antigravity wouldn’t do this request.",
  max_tokens: "Antigravity’s answer was too long. Try a shorter request.",
  max_turn_requests:
    "Paused. Antigravity took too many steps. Ask to continue.",
};

class Antigravity extends WhisperGateway {
  static label = "Antigravity";

  constructor(key, callbacks, deps = {}) {
    super(key, callbacks, deps.request);
    this.deps = deps;
    this.command = deps.command ?? findAgy();
    // Nothing runs while the person isn't there.
    this.ponder = undefined;
  }
  // agy, signed in, with one conversation for this connection.
  ready() {
    this.opening ??= this.open().catch((error) => {
      this.opening = null;
      this.acp?.close();
      this.acp = null;
      throw error;
    });
    return this.opening;
  }
  async open() {
    if (!this.command) throw Error(notInstalled);
    const userData = this.userData || defaultUserData();
    this.link ??= startBridge({
      userData,
      name: "antigravity",
      handle: (method, params) => this.tool(method, params),
      ...(this.deps.platform ? { platform: this.deps.platform } : {}),
    });
    await this.link.listening;
    const acp = new (this.deps.Acp ?? Acp)(this.command, this.deps);
    this.acp = acp;
    acp.onAsk = async (method, params) => {
      if (method === "session/request_permission") return permission(params);
      throw Error("Not supported");
    };
    acp.onUpdate = (params) => this.update(params);
    acp.onExit = (error) => {
      if (this.acp !== acp) return;
      this.acp = null;
      this.opening = null;
      if (this.working?.()) this.turn?.abort();
      this.exitError = error;
    };
    const started = await start(
      acp,
      {
        cwd: this.deps.cwd || os.tmpdir(),
        mcpServers: [this.server(userData)],
      },
      () => this.status("Sign in to Antigravity in your browser…"),
    );
    this.session = started.session;
    this.images = started.images;
  }
  // Opensky's tool server, as agy starts it. Electron runs it as Node.
  server(userData) {
    const file =
      this.deps.serverFile || path.join(__dirname, "mcp", "server.js");
    return {
      name: "opensky",
      command: this.deps.node || process.execPath,
      args: [file],
      env: [
        { name: "ELECTRON_RUN_AS_NODE", value: "1" },
        { name: "OPENSKY_LINK", value: "antigravity" },
        { name: "OPENSKY_USER_DATA", value: userData },
      ],
    };
  }
  update(params) {
    if (params?.sessionId !== this.session || !this.current) return;
    const update = params.update || {};
    if (
      update.sessionUpdate === "agent_message_chunk" &&
      update.content?.type === "text" &&
      typeof update.content.text === "string"
    ) {
      this.current.answer = (this.current.answer + update.content.text).slice(
        -8000,
      );
    } else if (update.sessionUpdate === "tool_call") this.status("Working…");
  }
  // What agy's tool server asks for, during a request only.
  async tool(method, params) {
    if (method === "tools") return { tools: agentTools(desktopTool(this)) };
    const current = this.current;
    if (!current) throw Error(idle);
    const alive = () => this.current === current && !current.signal.aborted;
    if (!alive()) throw Error(stopped);
    if (method !== "look" && method !== "act") throw Error("Unknown request.");
    try {
      this.status(method === "look" ? "Looking…" : "Acting…");
      const shot =
        method === "look"
          ? await current.agent.look(alive)
          : await current.agent.act(params?.steps, alive);
      if (!alive()) throw Error(stopped);
      this.status("Thinking…");
      return {
        image: shot.image,
        hint: [shot.prompt, shot.hint].filter(Boolean).join("\n"),
        result: shot.result,
      };
    } catch (error) {
      if (!alive()) throw Error(stopped);
      // Paused by the checks, or the person took over: the person decides.
      if (String(error?.message).startsWith("Paused")) {
        current.paused = error.message;
        this.acp?.notify("session/cancel", { sessionId: this.session });
        throw Error(stopped);
      }
      throw error;
    }
  }
  async think({ text, audio, note, turn }) {
    if (audio) throw Error("Antigravity needs speech turned into text here.");
    this.status("Starting Antigravity…");
    await this.ready();
    if (turn.signal.aborted) return;
    const current = {
      agent: new (this.deps.AgentSession ?? AgentSession)(this),
      signal: turn.signal,
      answer: "",
    };
    this.current = current;
    const cancel = () =>
      this.acp?.notify("session/cancel", { sessionId: this.session });
    turn.signal.addEventListener("abort", cancel, { once: true });
    try {
      this.arm();
      this.status("Looking…");
      const shot = await current.agent.look(() => !turn.signal.aborted);
      if (turn.signal.aborted) return;
      const words = [
        brief,
        this.preferences,
        note ?? text,
        shot.prompt,
        shot.hint,
      ]
        .filter(Boolean)
        .join("\n\n");
      const picture = /^data:(image\/(?:jpeg|png));base64,(.*)$/s.exec(
        shot.image || "",
      );
      const prompt = [{ type: "text", text: words }];
      if (this.images && picture)
        prompt.push({ type: "image", mimeType: picture[1], data: picture[2] });
      this.unfinished = { text };
      this.status("Thinking…");
      const result = await this.acp.request("session/prompt", {
        sessionId: this.session,
        prompt,
      });
      if (turn.signal.aborted) return;
      if (current.paused) throw Error(current.paused);
      if (failures[result?.stopReason])
        throw Error(failures[result.stopReason]);
      const answer = current.answer.trim() || "Done";
      this.unfinished = null;
      this.remember(text, answer);
      this.done(answer);
    } catch (error) {
      if (turn.signal.aborted) return;
      if (current.paused) throw Error(current.paused);
      throw error;
    } finally {
      turn.signal.removeEventListener("abort", cancel);
      if (this.current === current) this.current = null;
    }
  }
  close() {
    super.close?.();
    this.closed = true;
    this.current = null;
    this.acp?.close();
    this.acp = null;
    this.link?.close();
    this.link = null;
  }
}

module.exports = { Antigravity, Acp, findAgy, checkAgy, permission, brief };
