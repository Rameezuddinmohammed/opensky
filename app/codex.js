const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { createInterface } = require("node:readline");
const { homedir, tmpdir } = require("node:os");
const { join, dirname, delimiter } = require("node:path");
const {
  existsSync,
  realpathSync,
  statSync,
  accessSync,
  constants,
} = require("node:fs");
const {
  validate,
  navigation,
  LocalCommands,
  correction,
  oneAtATime,
} = require("./commands");
const { View, desktopTool } = require("./zoom");
const { complete } = require("./complete");
const { ready, transcribe } = require("./local-services");
const { quickInstructions: instructions } = require("./realtime");
const { Speech, noTranscript, holds, heardAside } = require("./speech");
const { earlyHooks, settleEarly, earlyNote } = require("./early");
const { takeProviderEnvironment } = require("./providers");
const { connectorPath } = require("./connector");
const { difficulty, pick } = require("./effort");
const { laterInstructions } = require("./later");

const homebrew = ["/opt/homebrew/bin", "/usr/local/bin"];
// Finder's PATH may omit Homebrew even when npm installed the launcher.
function macNode(dir, search) {
  for (const bin of [dir, ...search, ...homebrew]) {
    if (!bin.startsWith("/")) continue;
    const node = join(bin, "node");
    try {
      if (!statSync(node).isFile()) continue;
      accessSync(node, constants.X_OK);
      return node;
    } catch {
      // Try the next installation.
    }
  }
}

function command() {
  const own = connectorPath();
  if (own && existsSync(own)) return [own, []];
  const win = process.platform === "win32";
  const home = homedir();
  const search = (process.env.PATH || "").split(delimiter);
  const folders = [
    join(home, ".local", "bin"),
    join(home, ".codex", "packages", "standalone", "current", "bin"),
    ...(win
      ? [join(process.env.APPDATA || home, "npm")]
      : [...homebrew, "/Applications/Codex.app/Contents/Resources"]),
    ...search,
  ];
  for (const dir of folders.filter(Boolean)) {
    const file = join(dir, win ? "codex.exe" : "codex");
    if (existsSync(file)) {
      const real = realpathSync(file);
      if (!real.endsWith(".js")) return [file, []];
      if (process.platform === "darwin") {
        const node = macNode(dir, search);
        if (node) return [node, [real]];
        continue;
      }
      const node = join(dirname(file), "node");
      return [existsSync(node) ? node : "node", [real]];
    }
    const js = join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (win && existsSync(js)) return ["node.exe", [js]];
  }
  throw Error(
    "Sign in with ChatGPT in Settings first. Opensky adds the Codex CLI for you.",
  );
}

class Server {
  // realtime turns on the CLI's live voice mode, for two-way voice only.
  constructor({ realtime = false } = {}) {
    const [program, args] = command();
    const env = { ...process.env };
    takeProviderEnvironment(env);
    this.child = spawn(
      program,
      [
        ...args,
        "app-server",
        "--stdio",
        "-c",
        'model_provider="openai"',
        "-c",
        'web_search="disabled"',
        "-c",
        "features.shell_tool=false",
        "-c",
        "features.apps=false",
        ...(realtime ? ["--enable", "realtime_conversation"] : []),
      ],
      {
        env,
        cwd: tmpdir(),
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    this.pending = new Map();
    this.seq = 0;
    this.child.once("error", () =>
      this.close("Could not launch Codex. Check the CLI installation."),
    );
    this.child.once("exit", () =>
      this.close("Codex stopped. Update the Codex CLI and retry."),
    );
    this.child.stdin.on("error", () =>
      this.close("Lost the connection to Codex."),
    );
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      if (this.closed) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      if (msg.method) {
        if (msg.id != null && msg.method !== "item/tool/call") {
          this.send({
            id: msg.id,
            error: { code: -32601, message: "Unsupported request" },
          });
          return;
        }
        // readline can deliver several lines before an await resumes. Let
        // the preceding turn/start response bind its ID before dispatching
        // the next line. receive still checks the live turn and thread.
        queueMicrotask(() => {
          if (!this.closed) this.onEvent?.(msg);
        });
      } else this.pending.get(msg.id)?.(msg);
    });
  }
  send(msg) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(msg) + "\n");
  }
  request(method, params = {}) {
    if (this.closed) return Promise.reject(Error("Codex disconnected."));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(
        () =>
          this.pending.get(id)?.({
            error: { message: "Codex timed out during " + method },
          }),
        30000,
      );
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (msg.error)
          reject(Error(msg.error.message || "Codex request failed."));
        else resolve(msg.result);
      });
      this.send({ id, method, params });
    });
  }
  async account() {
    await this.request("initialize", {
      clientInfo: {
        name: "opensky",
        title: "Opensky",
        version: require("../package.json").version,
      },
      capabilities: { experimentalApi: true },
    });
    this.send({ method: "initialized", params: {} });
    const res = await this.request("account/read", {
      refreshToken: false,
    });
    return res?.account?.type === "chatgpt";
  }
  close(message) {
    if (this.closed) return;
    this.closed = true;
    for (const reject of this.pending.values())
      reject({ error: { message: message || "Cancelled" } });
    this.child.stdin.end();
    this.child.kill();
    if (message) this.onError?.(message);
  }
}

// Remember only the last inline screenshot sent in this turn. A remote URL
// could return different pixels on every request.
function frameHash(url) {
  if (
    typeof url !== "string" ||
    !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url) ||
    (url.length - url.indexOf(",") - 1) % 4
  )
    return;
  return createHash("sha256").update(url).digest("hex");
}

// Each guess is a ChatGPT turn, so keep them few.
const maxGuesses = 2;
const droppedNote =
  "An earlier message in this conversation came from the first part of what I said and was cancelled. Nothing from it ran. Use only this request.";
const same = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// Newer models call desktop from a script, which gets the result as one string:
// a few lines of text and then the picture as a data URL. The model only sees
// what the script passes on. Without this it looks at nothing, and asks for the
// same screen again.
const codeInstructions = `
If you call desktop from code, make one call per script and always show its whole result, exactly like this: const r = await tools.desktop({ steps: [ … ] }); for (const line of String(r).split("\\n")) line.startsWith("data:image/") ? image(line) : text(line);`;

class Subscription {
  constructor(_, callbacks, Transport = Server) {
    Object.assign(this, callbacks);
    this.generation = 0;
    this.rate = this.localVoice ? 16000 : 24000;
    this.server = new Transport();
    this.server.onError = (message) => this.fail(message);
    this.server.onEvent = (msg) => {
      const g = this.generation;
      this.receive(msg).catch((e) => {
        if (this.generation === g) this.fail(e.message);
      });
    };
    this.speech = new Speech(
      () => {
        // Off unless they turn it on: while a request runs, new words wait
        // to be heard out before anything is cancelled.
        if (holds(this)) return;
        this.interrupt();
        this.status("Listening…");
      },
      (url, pending, early) => {
        const g = this.generation;
        this.ask(null, url, pending, early).catch((e) => {
          if (g === this.generation) this.fail(e.message);
        });
      },
      this.prepare,
      this.rate,
      this.working,
    );
    if (this.localVoice) {
      this.shortcuts ??= new LocalCommands();
      this.request ??= fetch;
      this.speech.useLocalTranscription(
        (audio, signal, heard) =>
          transcribe(
            audio,
            this.request,
            signal,
            this.language,
            this.tr,
            heard,
          ),
        this.partial && ((text) => this.partial(text)),
        (text) => {
          // A screenshot may still have a qualifier. Only navigation and
          // numbered controls can skip the longer pause.
          const step = this.shortcuts.peek(text, this.language);
          return (
            (!step || navigation(step)) &&
            complete(text, this.shortcuts, this.language)
          );
        },
        earlyHooks(this),
      );
      // Off unless they turn it on: start ChatGPT on what they've said
      // when they pause. Nothing it asks to do runs until the words are
      // final and the same.
      if (this.askEarly && this.local) {
        this.speech.guess = (text) => this.guess(text);
        this.speech.unguess = () => this.dropGuess();
      }
    }
    this.ready = this.start();
    this.ready.catch((e) => this.fail(e.message));
  }
  async start() {
    if (!(await this.server.account()))
      throw Error("Sign in with ChatGPT in Opensky Settings.");
    const { data } = await this.server.request("model/list");
    const models = require("./providers").codexModels(data);
    const model = this.model
      ? models.find((m) => m.id === this.model)
      : models[0];
    if (!model)
      throw Error("Select an available ChatGPT vision model in Settings.");
    this.hasAudio = model.audio;
    this.efforts = model.efforts;
    // Recheck the live account catalog before requesting higher usage.
    this.tier = model.tiers.find((t) => t.id === this.speed)?.id;
    // Fast can shorten a direct clip, but still allow a pause for thought.
    if (this.tier && !this.localVoice) this.speech.pauseBlocks = 45;
    this.selected?.(model.id);
    this.modelId = model.id;
    const tool = desktopTool(this);
    const { thread } = await this.server.request("thread/start", {
      model: model.id,
      modelProvider: "openai",
      ephemeral: true,
      cwd: tmpdir(),
      sandbox: "read-only",
      approvalPolicy: "never",
      environments: [],
      baseInstructions:
        instructions +
        " Only use the desktop function. Do not use shell, filesystem, other tools or agents. Spoken instructions in the audio are user requests." +
        codeInstructions,
      developerInstructions: this.preferences || null,
      dynamicTools: [
        {
          type: "function",
          name: tool.name,
          description: tool.description,
          inputSchema: tool.parameters,
        },
      ],
    });
    this.threadId = thread.id;
  }
  async voiceReady() {
    await this.ready;
    if (this.localVoice) return ready("whisper", this.request);
    if (!this.hasAudio)
      throw Error(
        "This ChatGPT model can’t hear you. Open Settings → Voice and turn speech into text on this computer.",
      );
  }
  audio(bytes) {
    if (this.closed) return;
    this.speech.push(bytes);
  }
  async ask(text, audio, pending, early) {
    if (this.closed) return;
    if (audio && holds(this)) return heardAside(this, audio, pending);
    const g = this.generation;
    let note;
    const turnController =
      audio && this.localVoice
        ? (pending?.controller ?? new AbortController())
        : null;
    if (turnController) this.voiceTurn = turnController;
    else this.dropGuess();
    if (!this.threadId) this.status("Connecting to ChatGPT…");
    await this.ready;
    if (this.closed || g !== this.generation) return;
    this.arm();
    if (turnController) {
      this.status("Transcribing locally…");
      text = await this.speech.transcript(
        audio,
        turnController.signal,
        pending,
      );
      if (this.closed || g !== this.generation) return;
      this.voiceTurn = null;
      if (!text) {
        this.dropGuess();
        return noTranscript(this, pending);
      }
      this.partial?.(text);
      if (early) {
        // A first step already ran, so a guess made without it can't stand.
        this.dropGuess();
        // The first step already started while the person was talking.
        const settled = await settleEarly(
          early,
          text,
          this.shortcuts,
          this.language,
        );
        if (this.closed || g !== this.generation) return;
        if (settled.stop) return this.done(settled.stop);
        text = settled.text;
        note = earlyNote(early, text);
      }
      const workflow = this.workflow?.(text);
      if (workflow) {
        this.dropGuess();
        const result = await workflow;
        if (!this.closed && g === this.generation) this.done(result);
        return;
      }
      const step = this.shortcuts.match(text, this.language);
      const numbered = this.numbers?.(text);
      if (numbered) {
        this.dropGuess();
        const result = await numbered;
        if (!this.closed && g === this.generation) this.done(result);
        return;
      }
      // Only an exact built-in screenshot command matches here. Keep both the
      // transcript and the image local, with the usual clipboard review.
      if (navigation(step) || step?.action === "copy_region") {
        this.dropGuess();
        const result = await this.act(validate([step]), true);
        if (this.closed || g !== this.generation) return;
        this.shortcuts.completed(step);
        return this.done(result || "Done · " + text);
      }
      if (this.point && (await this.point(text))) {
        this.dropGuess();
        if (!this.closed && g === this.generation) this.done("Marked");
        return;
      }
      if (this.closed || g !== this.generation) return;
      // Off unless they turn it on: “no, I meant …” carries what it corrects.
      note ??= this.correct?.(text);
      audio = null;
      // A guess was asked at low effort. A request that needs more starts over.
      if (this.harder(text)) this.dropGuess();
      if (await this.keepGuess(text, early, g)) return;
    }
    const dropped = this.dropped;
    this.dropped = false;
    this.guesses = 0;
    this.status("Looking…");
    const view = new View(this);
    const shot = await view.read(() => !this.closed && g === this.generation);
    if (this.closed || g !== this.generation) return;
    const { image: url, hint } = shot;
    const effort = this.effortFor(audio ? "" : (note ?? text));
    this.status(effort === "low" ? "Thinking…" : "Thinking harder…");
    const input = [
      { type: "image", url },
      ...(hint ? [{ type: "text", text: hint, text_elements: [] }] : []),
      audio
        ? { type: "audio", url: audio }
        : { type: "text", text: note ?? text, text_elements: [] },
      ...(dropped
        ? [{ type: "text", text: droppedNote, text_elements: [] }]
        : []),
    ];
    const start = (effort) =>
      this.server.request("turn/start", {
        threadId: this.threadId,
        input,
        effort,
        ...(this.tier ? { serviceTierForTurn: this.tier } : {}),
      });
    // A model that turns the higher level down still gets the request.
    let turn;
    try {
      ({ turn } = await start(effort));
    } catch (e) {
      if (effort === "low" || this.closed || g !== this.generation) throw e;
      ({ turn } = await start("low"));
    }
    if (g !== this.generation || this.closed) {
      this.abort(turn.id);
      return;
    }
    this.current = {
      id: turn.id,
      reply: "",
      rounds: 0,
      view,
      lastFrame: frameHash(url),
      frameChanged: false,
    };
  }
  // Ask and come back: its own short-lived thread with no tools, at the
  // highest thinking level the model lists. It only reads.
  async ponder(question, image, signal) {
    await this.ready;
    if (signal.aborted) throw Error("Stopped");
    const { thread } = await this.server.request("thread/start", {
      model: this.modelId,
      modelProvider: "openai",
      ephemeral: true,
      cwd: tmpdir(),
      sandbox: "read-only",
      approvalPolicy: "never",
      environments: [],
      baseInstructions:
        laterInstructions + " Do not use shell, filesystem, tools or agents.",
      developerInstructions: this.preferences || null,
      dynamicTools: [],
    });
    const job = { reply: "" };
    const done = new Promise((resolve, reject) =>
      Object.assign(job, { resolve, reject }),
    );
    (this.laterThreads ??= new Map()).set(thread.id, job);
    const stop = () => {
      if (job.turn)
        this.server
          .request("turn/interrupt", { threadId: thread.id, turnId: job.turn })
          .catch(() => {});
      job.reject(Error("Stopped"));
    };
    signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      stop();
      job.reject(Error("ChatGPT took too long to answer."));
    }, 180000);
    try {
      const { turn } = await this.server.request("turn/start", {
        threadId: thread.id,
        input: [
          ...(image ? [{ type: "image", url: image }] : []),
          { type: "text", text: question, text_elements: [] },
        ],
        effort: pick("high", this.efforts),
        ...(this.tier ? { serviceTierForTurn: this.tier } : {}),
      });
      job.turn = turn.id;
      if (signal.aborted) stop();
      return await done;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      this.laterThreads.delete(thread.id);
    }
  }
  laterEvent(job, { id, method, params: p }) {
    // It has no tools, so anything it asks to run is turned down.
    if (id != null)
      return void this.server.send({
        id,
        result: { success: false, contentItems: [] },
      });
    if (method === "item/agentMessage/delta" && typeof p.delta === "string")
      job.reply += p.delta;
    if (
      method === "item/completed" &&
      p.item?.type === "agentMessage" &&
      typeof p.item.text === "string"
    )
      job.reply = p.item.text;
    if (method === "turn/completed") {
      if (p.turn?.status !== "completed")
        job.reject(Error(p.turn?.error?.message || "ChatGPT stopped early."));
      else job.resolve(job.reply);
    }
  }
  async receive(msg) {
    const later = this.laterThreads?.get(msg?.params?.threadId);
    if (later) return this.laterEvent(later, msg);
    // Until the words are final, keep everything ChatGPT sends. Nothing
    // runs and nothing shows.
    if (this.current?.guess) return void this.current.queue.push(msg);
    const { id, method, params: p } = msg;
    const active = this.current;
    if (
      !active ||
      p?.threadId !== this.threadId ||
      (p.turnId || p.turn?.id) !== active.id
    ) {
      if (id != null)
        this.server.send({ id, result: { success: false, contentItems: [] } });
      return;
    }
    if (method === "item/tool/call") {
      if (id == null || active.seen?.has(id))
        throw Error("Paused · Duplicate tool request.");
      (active.seen ??= new Set()).add(id);
      if (p.tool !== "desktop" || ++active.rounds > 20)
        throw Error("Paused. Ask to continue.");
      // Another one is still running, or it was invalid and ends the request.
      if (active.pending) {
        this.server.send({
          id,
          result: {
            success: false,
            contentItems: [{ type: "inputText", text: oneAtATime }],
          },
        });
        return;
      }
      const steps = p.arguments?.steps;
      // Keep the turn blocked if validation fails. Another event can
      // arrive before the transport handles the rejected promise.
      active.pending = true;
      let next;
      try {
        next = active.view.resolve(steps);
      } catch (error) {
        const fix = !active.replanned && correction(steps, error, active);
        if (!fix) throw error;
        active.replanned = { round: active.rounds, error };
        active.reply = "";
        this.server.send({
          id,
          result: {
            success: false,
            contentItems: [
              {
                type: "inputText",
                text:
                  "Nothing ran in this call. Do not repeat earlier actions. " +
                  fix,
              },
            ],
          },
        });
        active.pending = false;
        return;
      }
      let result, box;
      try {
        box = next.box;
        result = box
          ? "Read only. No input sent."
          : await active.view.act(next.steps);
      } catch (e) {
        if (this.current !== active) return;
        throw e;
      }
      if (this.current !== active) return;
      this.arm();
      const shot = await active.view.read(() => this.current === active, box);
      if (this.current !== active) return;
      const { image: imageUrl, hint, prompt } = shot;
      const hash = frameHash(imageUrl);
      // Changing between a close-up and a full view always needs a picture,
      // even if every pixel is the same color.
      const unchanged = !prompt && hash && hash === active.lastFrame;
      // A wait immediately after a screen transition can leave the model
      // referring to the old target. Show the settled view once. Later waits
      // on the same screen still get just the result and fresh control hints.
      const repeatForWait =
        unchanged &&
        active.frameChanged &&
        steps.every((step) => step.action === "wait");
      const contentItems = [
        {
          type: "inputText",
          text: [
            result || "Executed",
            prompt,
            repeatForWait &&
              "The screen stayed the same while waiting. Use the attached image.",
            unchanged &&
              !repeatForWait &&
              "Fresh screenshot is unchanged. Refer to the last image in this turn.",
            hint,
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ];
      if (!unchanged || repeatForWait)
        contentItems.push({ type: "inputImage", imageUrl });
      active.pending = false;
      this.server.send({ id, result: { success: true, contentItems } });
      active.frameChanged = Boolean(hash && active.lastFrame && !unchanged);
      active.lastFrame = hash;
      this.status("Checking…");
    }
    if (method === "item/agentMessage/delta" && typeof p.delta === "string")
      this.status((active.reply += p.delta));
    if (
      method === "item/completed" &&
      p.item?.type === "agentMessage" &&
      typeof p.item.text === "string"
    )
      active.reply = p.item.text;
    if (method === "turn/completed") {
      if (active.pending)
        throw Error("ChatGPT ended the turn during an action.");
      this.current = null;
      if (p.turn?.status !== "completed")
        throw Error(p.turn?.error?.message || "ChatGPT request interrupted.");
      if (active.replanned?.round === active.rounds && !active.reply.trim())
        throw active.replanned.error;
      this.done(active.reply || "Done");
    }
  }
  // The person paused. Start on their words with the screen as it is, while
  // the pause confirms them. Only words that would go to ChatGPT anyway.
  guess(text) {
    if (
      !this.askEarly ||
      this.closed ||
      this.current ||
      this.guessing ||
      !this.threadId ||
      (this.guesses ?? 0) >= maxGuesses ||
      this.local?.(text) ||
      this.shortcuts.peek(text, this.language) ||
      complete(text, this.shortcuts, this.language)
    )
      return;
    this.guesses = (this.guesses ?? 0) + 1;
    const g = this.generation;
    const guess = { text, generation: g, background: true };
    this.guessing = guess;
    guess.started = this.startGuess(guess).catch(() => {
      if (this.guessing === guess) this.dropGuess();
    });
  }
  async startGuess(guess) {
    const alive = () =>
      !this.closed &&
      this.guessing === guess &&
      this.generation === guess.generation;
    // While they're still talking, Stop stays in reach, so the picture
    // is taken without moving the bar. Later pictures in the turn are the
    // usual ones.
    const client = Object.create(this);
    client.frame = (...args) =>
      guess.background ? this.frame(true, true) : this.frame(...args);
    const view = new View(client);
    const shot = await view.read(alive);
    if (!alive() || !shot) return;
    const { image: url, hint } = shot;
    const { turn } = await this.server.request("turn/start", {
      threadId: this.threadId,
      input: [
        { type: "image", url },
        ...(hint ? [{ type: "text", text: hint, text_elements: [] }] : []),
        { type: "text", text: guess.text, text_elements: [] },
      ],
      effort: "low",
      ...(this.tier ? { serviceTierForTurn: this.tier } : {}),
    });
    if (!alive()) {
      this.abort(turn.id);
      return;
    }
    this.current = {
      id: turn.id,
      reply: "",
      rounds: 0,
      view,
      lastFrame: frameHash(url),
      frameChanged: false,
      guess,
      queue: [],
    };
    guess.turn = this.current;
  }
  // They went on talking, or the words changed: nothing from the guess runs.
  dropGuess() {
    const guess = this.guessing;
    if (!guess) return;
    this.guessing = null;
    this.dropped = true;
    this.guessesDropped = (this.guessesDropped ?? 0) + 1;
    if (this.current?.guess === guess) {
      // Answer what was held, so the turn ends cleanly. None of it ran.
      for (const { id } of this.current.queue)
        if (id != null)
          this.server.send({
            id,
            result: { success: false, contentItems: [] },
          });
      this.abort(this.current.id);
      this.current = null;
    }
  }
  // Off unless they turn it on. Plain commands always stay at low effort.
  harder(text) {
    return Boolean(this.thinkHarder && text && difficulty(text) !== "low");
  }
  // The effort for this turn. Each raised turn counts against the hourly cap.
  effortFor(text) {
    if (!this.harder(text) || !this.thinkHarder.take()) return "low";
    return pick(difficulty(text), this.efforts);
  }
  // The final words decide. Same words: carry on from where the guess got.
  async keepGuess(text, early, g) {
    const guess = this.guessing;
    if (!guess) return false;
    await guess.started;
    if (this.closed || g !== this.generation) return true;
    if (
      this.guessing !== guess ||
      early ||
      !guess.turn ||
      this.current !== guess.turn ||
      same(guess.text) !== same(text)
    ) {
      this.dropGuess();
      return false;
    }
    this.guessing = null;
    this.guesses = 0;
    this.guessesUsed = (this.guessesUsed ?? 0) + 1;
    const active = guess.turn;
    const queue = active.queue;
    active.guess = null;
    active.queue = null;
    guess.background = false;
    this.status("Thinking…");
    for (const msg of queue) {
      if (this.current !== active) break;
      await this.receive(msg);
    }
    return true;
  }
  abort(turnId) {
    this.server
      .request("turn/interrupt", { threadId: this.threadId, turnId })
      .catch(() => {});
  }
  interrupt() {
    this.dropGuess();
    this.generation++;
    this.guesses = 0;
    this.voiceTurn?.abort();
    this.voiceTurn = null;
    this.speech.reset();
    if (this.current) this.abort(this.current.id);
    this.current = null;
    this.cancel();
  }
  close() {
    this.closed = true;
    this.guessing = null;
    this.generation++;
    this.voiceTurn?.abort();
    this.voiceTurn = null;
    this.speech.reset();
    this.current = null;
    for (const job of this.laterThreads?.values() ?? [])
      job.reject(Error("The connection closed before the answer came back."));
    this.server.close();
  }
  fail(message) {
    if (!this.closed) {
      this.close();
      this.error(message);
    }
  }
}
module.exports = { Subscription, Server, command };
