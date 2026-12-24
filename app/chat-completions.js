const { conversation } = require("./conversation");
const { Speech, noTranscript, holds, heardAside } = require("./speech");
const { settleEarly, earlyNote } = require("./early");
const { difficulty } = require("./effort");
const { laterInstructions } = require("./later");
const { readMessage, IncompleteResponseError } = require("./chat-stream");
const { quickInstructions: instructions } = require("./realtime");
const {
  tool,
  validate,
  maxSteps,
  LocalCommands,
  correction,
  oneAtATime,
} = require("./commands");
const { View, desktopTool } = require("./zoom");

// This check only adds a hint to the displayed answer. Some gateways leave
// a closing tool tag and an extra brace after the JSON. Never dispatch it.
function desktopAsText(content) {
  const text = content.trim();
  if (!text.startsWith("{") && !text.startsWith("<tool_call>")) return false;
  try {
    const plan = JSON.parse(
      text.replace(/^<tool_call>/, "").replace(/}}?\s*<\/tool_call>$/, "}"),
    );
    if (Object.keys(plan).length !== 1) return false;
    validate(plan.steps);
    return true;
  } catch {
    return false;
  }
}

// A rejected request can quote the Authorization header, for example when the
// key contains a line break. Match only known causes. Never show the raw error.
function requestFailure(error) {
  if (error?.name === "TimeoutError") return "{provider} timed out. Try again.";
  if (error instanceof IncompleteResponseError)
    return "The response from {provider} ended early. Check your connection.";
  switch (error?.cause?.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Could not resolve {provider}. Check your network and DNS.";
    case "ECONNREFUSED":
      return "The {provider} connection was refused. Check your network or proxy settings.";
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return "Could not reach {provider}. Check your network or proxy settings.";
    case "CERT_NOT_YET_VALID":
    case "CERT_HAS_EXPIRED":
    case "CERT_REVOKED":
    case "CERT_UNTRUSTED":
    case "CERT_REJECTED":
    case "CERT_SIGNATURE_FAILURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_GET_ISSUER_CERT":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return "Could not verify the {provider} server certificate. Check your device clock or contact your network administrator.";
    default:
      return "{provider} request failed. Check your network and API key.";
  }
}

// What the history says about a request that never got its answer.
const interrupted =
  "The user interrupted this before it was finished. Some of it may be done. Continue it only if the next request is about it.";
class ChatCompletions {
  constructor(key, callbacks, request = fetch) {
    Object.assign(this, callbacks);
    this.shortcuts ??= new LocalCommands();
    this.key = key;
    this.request = request;
    this.history = [];
    this.rate = this.constructor.rate;
    this.speech = new Speech(
      () => {
        // Off unless they turn it on: while a request runs, new words wait
        // to be heard out before anything is cancelled.
        if (holds(this)) return;
        this.interrupt();
        this.status("Listening…");
      },
      (audio, pending, early) => this.ask(null, audio, pending, early),
      this.prepare,
      this.rate,
      this.working,
    );
  }
  audio(data) {
    if (this.closed) return;
    this.speech.push(data);
  }
  async ask(text, audio, pending, early) {
    if (this.closed) return;
    if (audio && holds(this)) return heardAside(this, audio, pending);
    this.turn?.abort();
    let note;
    const { label } = this.constructor;
    const endpoint = this.constructor.endpoint ?? this.endpoint;
    const turn = pending?.controller ?? new AbortController();
    this.turn = turn;
    try {
      if (audio && this.speech.recognize) {
        this.arm();
        this.status("Transcribing locally…");
        text = await this.speech.transcript(audio, turn.signal, pending);
        if (turn.signal.aborted) return;
        if (!text) return noTranscript(this, pending);
        this.partial?.(text);
        if (early) {
          // The first step already started while the person was talking.
          const settled = await settleEarly(
            early,
            text,
            this.shortcuts,
            this.language,
          );
          if (turn.signal.aborted) return;
          if (settled.stop) return this.done(settled.stop);
          text = settled.text;
          note = earlyNote(early, text);
        }
        const workflow = this.workflow?.(text);
        if (workflow) {
          const result = await workflow;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        const step = this.shortcuts.match(text, this.language);
        const numbered = this.numbers?.(text);
        if (numbered) {
          const result = await numbered;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        if (step) {
          const result = await this.act(validate([step]), true);
          if (turn.signal.aborted) return;
          this.shortcuts.completed(step);
          this.done(result || "Done · " + text);
          return;
        }
        if (this.point && (await this.point(text))) {
          if (!turn.signal.aborted) this.done("Marked");
          return;
        }
        if (turn.signal.aborted) return;
        // Off unless they turn it on: “no, I meant …” carries what it corrects.
        note ??= this.correct?.(text);
        audio = null;
      }
      await this.think({ text, audio, note, turn, label, endpoint });
    } catch (e) {
      if (turn.signal.aborted) return;
      this.fail(
        e?.name === "TimeoutError" || e instanceof IncompleteResponseError
          ? this.failure(e)
          : e.message,
      );
    }
  }
  // The model’s part of a request: look, ask, act, until it answers.
  // Services that run their own loop replace this.
  async think({ text, audio, note, turn, label, endpoint }) {
    // “I meant green” about unfinished work asks for that work, not an answer.
    const dialogue =
      !audio &&
      this.history.at(-1)?.content !== interrupted &&
      conversation(text, this.history, this.preferences);
    const messages = dialogue || [
      { role: "system", content: instructions + "\n" + this.preferences },
      ...this.history,
    ];
    const prompt = audio
      ? {
          type: "input_audio",
          input_audio: { format: "wav", data: audio.split(",")[1] },
        }
      : { type: "text", text: note ?? text };
    this.unfinished = { text };
    // Off unless they turn it on: a request that needs more thought runs on
    // the stronger model of the same service, within the hourly cap.
    const harder =
      !dialogue &&
      !audio &&
      this.thinkHarder &&
      this.harderModel &&
      this.harderModel !== this.model &&
      difficulty(note ?? text) !== "low" &&
      this.thinkHarder.take();
    const seen = new Set();
    const view = new View(this);
    let box, correctionRound, strongRound;
    // One fresh try per request when the reply can't run. Nothing from
    // the rejected reply runs, and the same screen is used again. If the
    // fresh try fails too and they chose a stronger model for this, it
    // gets one try of its own on that screen, and the next round goes
    // back to their model.
    const retry = (i, fix) => {
      if (dialogue || !fix) return false;
      const stronger =
        this.stronger && this.stronger !== this.model && this.stronger;
      if (correctionRound === undefined) correctionRound = i + 1;
      else if (stronger && strongRound === undefined && i === correctionRound)
        strongRound = correctionRound = i + 1;
      else return false;
      const content = messages.at(-1).content;
      if (content.at(-1)?.text?.startsWith("Nothing ran")) content.pop();
      content.push({
        type: "text",
        text:
          "Nothing ran in your last reply. Do not repeat earlier actions. " +
          fix +
          " Or answer in text if no action is needed.",
      });
      return true;
    };
    for (let i = 0; i < 20; i++) {
      // A correction keeps the original screen binding and input baseline.
      if (i !== correctionRound) this.arm();
      if (!dialogue && i !== correctionRound) {
        this.status("Looking…");
        const shot = await view.read(() => !turn.signal.aborted, box);
        if (turn.signal.aborted) return;
        const { image: url, hint, prompt: mode } = shot;
        const content = [
          i
            ? {
                type: "text",
                text: mode || "Updated screen after your actions.",
              }
            : prompt,
          ...(hint ? [{ type: "text", text: hint }] : []),
          { type: "image_url", image_url: { url } },
        ];
        messages.push({ role: "user", content });
      }
      this.status(harder ? "Thinking harder…" : "Thinking…");
      const requestSignal = AbortSignal.any([
        turn.signal,
        AbortSignal.timeout(90000),
      ]);
      const res = await this.request(endpoint, {
        method: "POST",
        redirect: "error",
        signal: requestSignal,
        headers: {
          ...this.authorization(),
          "Content-Type": "application/json",
          ...this.constructor.headers,
        },
        body: JSON.stringify(
          harder || i === strongRound
            ? this.withModel(harder ? this.harderModel : this.stronger, () =>
                this.payload(messages, dialogue),
              )
            : this.payload(messages, dialogue),
        ),
      }).catch((e) => {
        throw Error(this.failure(e));
      });
      if (!res.ok)
        throw Error(
          {
            401: "Check your " + label + " API key.",
            402: label + " needs more credits.",
            429: label + " rate limit reached. Try again shortly.",
            529: label + " is busy. Try again shortly.",
          }[res.status] ||
            label +
              " returned " +
              res.status +
              // From 500 on it's the server that failed, not the request.
              (res.status < 500 ? ". Check model availability." : "."),
        );
      const message = await this.read(
        res,
        requestSignal,
        (partial) => {
          if (!turn.signal.aborted) this.status(partial);
        },
        label,
      );
      if (turn.signal.aborted) return;
      if (!message) throw Error("No response from " + label + ".");
      if (!message.tool_calls?.length) {
        if (typeof message.content !== "string" || !message.content.trim())
          throw Error("No answer from this model.");
        this.unfinished = null;
        this.remember(text, message.content);
        let answer = message.content;
        if (
          desktopAsText(answer) &&
          retry(
            i,
            "Steps written as text don't run. Send them in a desktop call.",
          )
        )
          continue;
        if (!dialogue && desktopAsText(answer)) {
          const hint =
            "These steps came back as text and didn’t run. Choose a model that supports native tool calls.";
          answer += "\n\n" + (this.tr?.(hint) ?? hint);
        }
        this.done(answer);
        return;
      }
      // Several calls at once: the first runs, and the AI hears that the
      // others weren't sent (each call needs its own picture).
      const [call, ...others] = message.tool_calls;
      if (
        dialogue ||
        message.tool_calls.some(
          (each) => !each?.id || each.function?.name !== tool.name,
        )
      ) {
        if (retry(i, "Use exactly one desktop call.")) continue;
        throw Error("Unsupported tool request.");
      }
      for (const each of message.tool_calls) {
        if (typeof each.id !== "string" || seen.has(each.id))
          throw Error("Paused · Duplicate tool request.");
        seen.add(each.id);
      }
      let parsed;
      try {
        parsed = JSON.parse(call.function.arguments);
      } catch {
        if (retry(i, "Send the desktop call again with valid JSON.")) continue;
        throw Error("Invalid tool arguments from " + label + ".");
      }
      let next;
      try {
        next = view.resolve(parsed?.steps);
      } catch (error) {
        // Discard even a string that looks like steps. Only a fresh
        // tool call can supply actions, within the same round limit.
        const fix = correction(parsed?.steps, error, {
          view,
          rounds: i + 1,
          steps: box ? "one step" : `1 to ${maxSteps} steps`,
        });
        if (retry(i, fix)) continue;
        throw error;
      }
      box = next.box;
      const result = box
        ? "Read only. No input sent."
        : await view.act(next.steps);
      if (turn.signal.aborted) return;
      messages.at(-1).content.splice(1);
      messages.push(
        message,
        {
          role: "tool",
          tool_call_id: call.id,
          content: result || "Executed",
        },
        ...others.map(({ id }) => ({
          role: "tool",
          tool_call_id: id,
          content: oneAtATime,
        })),
      );
    }
    throw Error("Paused after 20 steps.");
  }
  // Ask and come back: one answer that only reads, away from the turn on
  // screen. A new request, Listening or a correction never touches it.
  async ponder(question, image, signal) {
    const { label } = this.constructor;
    const endpoint = this.constructor.endpoint ?? this.endpoint;
    const messages = [
      {
        role: "system",
        content: [laterInstructions, this.preferences]
          .filter(Boolean)
          .join("\n"),
      },
      {
        role: "user",
        content: [
          { type: "text", text: question },
          ...(image ? [{ type: "image_url", image_url: { url: image } }] : []),
        ],
      },
    ];
    const requestSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(180000),
    ]);
    const res = await this.request(endpoint, {
      method: "POST",
      redirect: "error",
      signal: requestSignal,
      headers: {
        ...this.authorization(),
        "Content-Type": "application/json",
        ...this.constructor.headers,
      },
      body: JSON.stringify(
        this.withModel(this.laterModel || this.model, () =>
          this.payload(messages, true),
        ),
      ),
    }).catch((e) => {
      throw Error(this.failure(e));
    });
    if (!res.ok) throw Error(label + " returned " + res.status + ".");
    const message = await this.read(res, requestSignal, () => {}, label);
    if (typeof message?.content !== "string" || !message.content.trim())
      throw Error("No answer from this model.");
    return message.content;
  }
  // Builds one request for another model without changing theirs.
  withModel(model, build) {
    const own = this.model;
    this.model = model;
    try {
      return build();
    } finally {
      this.model = own;
    }
  }
  // Services with another request format replace these three.
  authorization() {
    return this.key ? { Authorization: "Bearer " + this.key } : {};
  }
  payload(messages, dialogue) {
    const { name, description, parameters } = desktopTool(this);
    return {
      model: this.model,
      ...(this.constructor.stream ? { stream: true } : {}),
      messages,
      tools: dialogue
        ? undefined
        : [{ type: "function", function: { name, description, parameters } }],
      ...this.options?.(),
    };
  }
  read(...args) {
    return readMessage(...args);
  }
  failure(error) {
    const text = requestFailure(error);
    const values = { provider: this.constructor.label };
    return (
      this.tr?.(text, values) ?? text.replace("{provider}", values.provider)
    );
  }
  remember(text, answer) {
    this.history = [
      ...this.history,
      { role: "user", content: text || "Previous spoken request" },
      { role: "assistant", content: answer },
    ].slice(-8);
  }
  interrupt() {
    // “No, make it green” only makes sense next to the request it corrects.
    if (this.unfinished) this.remember(this.unfinished.text, interrupted);
    this.unfinished = null;
    this.turn?.abort();
    this.speech.reset();
    this.cancel();
  }
  close() {
    this.closed = true;
    this.turn?.abort();
    this.speech.reset();
    this.history = [];
    this.unfinished = null;
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = ChatCompletions;
