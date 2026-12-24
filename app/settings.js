// Settings, one page at a time inside the bar. Changes apply at once. If one
// can't be saved, the control goes back and the page says why.
let page = "";
const followsWindow = () =>
  prefs.screens?.some((s) => s.id === "auto" && s.selected);
const here = () =>
  tr(
    prefs.platform === "darwin"
      ? "this Mac"
      : prefs.platform === "win32"
        ? "this PC"
        : "this computer",
  );
const set = async (name, value) =>
  applyPrefs(await sky.invoke("set", name, value));
// Run something from a page and show its problem there, not over it.
const attempt = (fn) => async (value) => {
  $("settings").querySelector(".problem")?.remove();
  try {
    await fn(value);
  } catch (error) {
    const text = tr(reason(error));
    $("settings").append(h("p.problem", { role: "alert" }, text));
    throw error;
  }
};
const quietly = (fn) => (value) => attempt(fn)(value).catch(() => {});
// An optional word to start requests with. Empty means any speech that
// sounds like a request counts.
function wakeWord() {
  const input = h("input.find", {
    value: prefs.wakeWord || "",
    placeholder: tr("Wake word, optional. For example: Sky"),
    "aria-label": tr("Wake word"),
    maxlength: 24,
    dir: "auto",
  });
  input.onchange = quietly(() => set("wakeWord", input.value.trim()));
  return h(
    "div",
    null,
    input,
    tip(
      tr(
        "With a wake word, only speech that starts with it counts, plus Stop.",
      ),
    ),
  );
}
// Wake and close Opensky with a snap, a whistle or a sound someone teaches it.
function soundWake() {
  const list = [
    { value: "", title: tr("Off") },
    { value: "snap", title: tr("Finger snap") },
    { value: "whistle", title: tr("Whistle") },
    {
      value: "mine",
      title: tr("My own sound"),
      detail: prefs.soundTaught ? "" : tr("Teach it first"),
      disabled: !prefs.soundTaught,
    },
  ];
  const state = teachState?.voice ? null : teachState;
  const status = !state
    ? ""
    : state.error
      ? state.error
      : state.done
        ? tr("Learned. Make the sound to wake or close Opensky.")
        : tr("Make your sound now: {heard} of {of}", {
            heard: state.heard || 0,
            of: state.of || 3,
          });
  const teach = btn(
    "sec",
    prefs.soundTaught ? tr("Teach it again") : tr("Teach my sound"),
    quietly(async () => {
      const done = await sky.invoke("teachSound");
      if (done) applyPrefs(done);
    }),
    { disabled: teaching },
  );
  return h(
    "div",
    null,
    choices(
      tr("Wake and close with a sound"),
      list,
      prefs.soundWake || "",
      attempt((value) => set("soundWake", value)),
    ),
    tip(
      tr(
        "The same sound opens Opensky and listens, or closes it and stops what it’s doing. While this is on, the microphone stays open on {here}. Nothing you say or play leaves it until you make the sound.",
        { here: here() },
      ),
    ),
    teach,
    status && h("p.tip", { role: "status" }, status),
  );
}
// Only my voice: they read five sentences, and it acts only on a voice that
// sounds like theirs. Off until they teach it and turn it on.
function myVoice() {
  const state = teachState?.voice ? teachState : null;
  const status = !state
    ? ""
    : state.error
      ? state.error
      : state.done
        ? tr("Learned. Turn it on to ignore other voices.")
        : tr("Read this aloud, {heard} of {of}: “{line}”", {
            heard: (state.heard || 0) + 1,
            of: state.of || 5,
            line: state.line || "",
          });
  const listening = !!state && !state.done && !state.error;
  return h(
    "div",
    null,
    toggles(
      tr("Only answer my voice"),
      prefs.voiceTaught
        ? tr(
            "Other voices, like a TV or someone nearby, are ignored. It can be wrong, mostly with very short or quiet speech. A word or two, like Stop, always gets through.",
          )
        : tr("Teach it your voice first."),
      prefs.onlyMyVoice,
      attempt((on) => set("onlyMyVoice", on)),
      { disabled: !prefs.voiceTaught },
    ),
    prefs.voiceTaught &&
      choices(
        tr("How strict"),
        [
          {
            value: "relaxed",
            title: tr("Relaxed"),
            detail: tr("Rarely misses you"),
          },
          { value: "balanced", title: tr("Balanced") },
          {
            value: "strict",
            title: tr("Strict"),
            detail: tr("Rarely lets others in"),
          },
        ],
        prefs.voiceStrictness || "relaxed",
        attempt((value) => set("voiceStrictness", value)),
      ),
    btn(
      "sec",
      prefs.voiceTaught ? tr("Teach it again") : tr("Teach my voice"),
      quietly(async () => {
        const done = await sky.invoke("teachVoice");
        if (done) applyPrefs(done);
      }),
      { disabled: listening || teaching },
    ),
    tip(
      tr(
        "It works on speech turned into text on {here}, and in dictation. What it learns is a few numbers about how you sound, kept on {here}.",
        { here: here() },
      ),
    ),
    // When the AI hears them directly, no speech is turned into text here,
    // so there's nothing for it to check.
    prefs.hears === "ai" &&
      tip(
        tr(
          "Right now your AI hears you directly, so this does nothing except in dictation.",
        ),
      ),
    status && h("p.tip", { role: "status" }, status),
  );
}
const languageName = (id) => {
  const entry = prefs.languages.find((l) => l.id === id);
  return entry?.native || entry?.label || tr("Automatic");
};
const askNames = {
  matters: "Moving, sending, buying, deleting",
  all: "Every click and keystroke",
  never: "Never asks",
};
function accessRows() {
  const { input, screen, mic } = prefs.permissions;
  const fix = (action) => () =>
    prefs.platform === "darwin" && action !== "mic"
      ? sky.invoke("openSetup", "access").catch(fail)
      : sky.invoke("permissions", action).then(watchAccess, fail);
  const rows = [];
  const add = (title, detail, state, action) => {
    const off = ["allow", "settings", "help", "restricted"].includes(state);
    rows.push({
      off,
      node: off
        ? h(
            "button.ln",
            { onclick: fix(action), disabled: state === "restricted" },
            h("span.st.no"),
            words(
              title,
              state === "restricted"
                ? tr("Turned off by whoever manages this computer")
                : detail,
            ),
            h(
              "span.r",
              null,
              h(
                "span.btn.sec.sm",
                null,
                tr(state === "help" ? "Help" : "Turn on"),
              ),
            ),
          )
        : row(title, detail, tr("On"), "ok"),
    });
  };
  if (prefs.voice) add(tr("Microphone"), tr("To hear you"), mic, "mic");
  if (prefs.platform === "win32") return rows;
  const action = prefs.platform === "linux" ? "help" : "input";
  add(
    tr("Click and type"),
    tr("Only when you ask for something"),
    input,
    action,
  );
  add(
    tr("See your screen"),
    tr("To find the right button"),
    screen,
    prefs.platform === "linux" ? "help" : "screen",
  );
  return rows;
}
// Access changes in System Settings. Notice when people come back.
async function watchAccess() {
  applyPrefs(await sky.invoke("settings"));
}
window.addEventListener("focus", () => {
  if (page === "access" || page === "main") watchAccess().catch(() => {});
});

function aiLine() {
  if (!prefs.configured) return tr("Not set up yet");
  const name = modelName(prefs.model);
  return tr(serviceName(prefs.provider)) + (name ? ", " + name : "");
}
function aiStatus() {
  const id = prefs.provider;
  if (id === "chatgpt") return tr("Signed in");
  if (id === "antigravity") return tr("Signed in to Antigravity");
  if (["here", "ollama", "studio", "minicpm"].includes(id))
    return tr("On {computer}", { computer: here() });
  const saved = prefs.credentials[id];
  if (id === "custom") return prefs.customBaseUrl;
  return saved?.env
    ? tr("Key from {variable}", { variable: saved.env })
    : tr("Key saved on {computer}", { computer: here() });
}
// Where the sound goes. Only ChatGPT works both ways without a live
// conversation, so only there it's a choice.
function hearing() {
  const computer = { computer: here() };
  if (prefs.provider !== "chatgpt")
    return tip(
      prefs.hears === "ai"
        ? tr("{service} hears you directly while you talk.", {
            service: tr(serviceName(prefs.provider)),
          })
        : tr(
            "Speech is turned into text on {computer}. The sound is never saved or sent.",
            computer,
          ),
    );
  return (
    prefs.voice &&
    toggles(
      tr("Turn speech into text on {computer}", computer),
      tr(
        prefs.hears === "here"
          ? "The sound is never saved or sent"
          : "Off. ChatGPT hears you directly.",
      ),
      prefs.hears === "here",
      attempt((on) => set("localVoice", on)),
    )
  );
}
const connect = async (connection, model) => {
  const saved = await sky.invoke("connect", { connection, model });
  if (saved) applyPrefs(saved);
  return saved;
};

// Identify the destination even when a model or permission changes the rows.
const section = (name, title, detail, props) =>
  opens(title, detail, () => go(name), { ...props, "data-page": name });

let checkResults = [],
  checking = false,
  checkError = false,
  navigation = 0;
function checkButton(label) {
  const button = btn("sec", tr(checking ? "Testing…" : label), async () => {
    if (checking) return;
    const visit = navigation;
    let shown = false;
    checkError = false;
    checking = button.disabled = true;
    button.textContent = tr("Testing…");
    try {
      const result = await sky.invoke("testAccess");
      if (visit !== navigation) return;
      checkResults = result;
      checking = false;
      go("checks");
      shown = true;
    } catch {
      if (visit === navigation) checkError = true;
    } finally {
      checking = false;
      if (!shown && ["access", "checks"].includes(page)) applyPrefs(prefs);
    }
  });
  button.disabled = checking;
  return button;
}
const pages = {
  main() {
    const off = accessRows().some((r) => r.off);
    const places =
      prefs.platform === "darwin" ? ["Menu bar", "Dock"] : ["Tray", "Taskbar"];
    return [
      section("ai", tr("Your AI"), aiLine()),
      section(
        "voice",
        tr("Voice"),
        !prefs.voice
          ? tr("Off")
          : prefs.hears === "ai"
            ? tr("Heard by {service}", {
                service: tr(serviceName(prefs.provider)),
              })
            : tr("Turned into text on {computer}", { computer: here() }),
      ),
      section("ask", tr("Ask before"), tr(askNames[prefs.reviewMode])),
      section(
        "access",
        tr("Access"),
        tr(off ? "Something is off" : "Everything is on"),
        { warn: off },
      ),
      section(
        "shortcut",
        tr("Shortcut"),
        prefs.shortcutKeys.join(" ") || tr("Not set"),
        { warn: !prefs.shortcutKeys.length && !prefs.shortcutFixed },
      ),
      prefs.platform !== "linux" &&
        row(
          tr("Show Opensky in"),
          "",
          segments(
            tr("Show Opensky in"),
            [
              ["bar", tr(places[0])],
              ["dock", tr(places[1])],
              ["both", tr("Both")],
            ],
            prefs.show,
            attempt((value) => set("show", value)),
          ),
        ),
      prefs.startAtLoginAvailable &&
        toggles(
          tr("Open at login"),
          "",
          prefs.startAtLogin,
          attempt((on) => sky.invoke("startAtLogin", on).then(applyPrefs)),
        ),
      section("more", tr("More"), "", {
        value: tr("Version {version}", { version: prefs.version }),
      }),
    ];
  },
  ai() {
    const service = serviceFor(prefs.provider);
    const chat = prefs.provider === "chatgpt";
    const list = chat
      ? chatModels.map((m) => ({ ...m, connection: "chatgpt" }))
      : (service?.models || []).filter((m) => !m.live || m.id === prefs.model);
    const current = prefs.provider + " " + prefs.model;
    const key = (m) => m.connection + " " + m.id;
    if (prefs.model && !list.some((m) => key(m) === current))
      list.push({
        connection: prefs.provider,
        id: prefs.model,
        name: modelName(prefs.model),
        detail: tr("The one you chose"),
      });
    const pair = livePair(prefs.provider);
    const stronger = strongerModel(prefs.provider, prefs.model);
    const live = isLive(prefs.provider);
    const name = tr(serviceName(prefs.provider));
    return [
      section(
        "switch",
        name,
        prefs.configured ? aiStatus() : tr("Not set up yet"),
        { value: tr("Switch") },
      ),
      list.length > 0 && h(".lab", null, tr("Model")),
      list.length > 0 &&
        choices(
          tr("Model"),
          list.map((m, i) => ({
            value: key(m),
            title: m.name,
            detail: tr(m.detail),
            badge: !i && list.length > 1 && !live && tr("Suggested"),
          })),
          current,
          attempt((value) => {
            const at = value.indexOf(" ");
            return connect(value.slice(0, at), value.slice(at + 1));
          }),
        ),
      (chat ||
        browsable.includes(prefs.provider) ||
        ["custom", "ollama"].includes(prefs.provider)) &&
        section("models", tr("More models"), ""),
      chat &&
        row(
          tr("Speed"),
          tr("Fast uses more of your plan"),
          segments(
            tr("Speed"),
            [
              ["", tr("Normal")],
              ["priority", tr("Fast")],
            ],
            prefs.speed === "ultrafast" ? "priority" : prefs.speed,
            attempt((value) => set("speed", value)),
          ),
        ),
      pair &&
        toggles(
          tr("Live conversation"),
          live
            ? followsWindow()
              ? tr(
                  "Your voice and the screen with the active window go to {service} until you stop.",
                  { service: name },
                )
              : tr("Your voice and screen go to {service} while you talk", {
                  service: name,
                })
            : tr("Follows along as you talk. Costs more."),
          live,
          attempt((on) => {
            const next = on ? pair.live : pair.quiet;
            return connect(next.connection, next.id);
          }),
        ),
      stronger &&
        toggles(
          tr("Ask {model} when stuck", { model: modelName(stronger) }),
          tr(
            "If {model} can’t get a step right twice, {stronger} tries once on the same screen. Costs more.",
            { model: modelName(prefs.model), stronger: modelName(stronger) },
          ),
          prefs.askStronger,
          attempt((on) => set("askStronger", on)),
        ),
      // Off by default. Plain commands never change; hard ones get more
      // thought, within an hourly cap, and the bar says so.
      (chat || stronger) &&
        toggles(
          tr("Think harder when a request needs it"),
          chat
            ? tr(
                "Hard requests get more thinking time from ChatGPT. Up to 10 an hour, and each uses more of your plan.",
              )
            : tr(
                "Hard requests go to {stronger}. Up to 10 an hour, and each costs more.",
                { stronger: modelName(stronger) },
              ),
          prefs.thinkHarder,
          attempt((on) => set("thinkHarder", on)),
        ),
      // Off by default. Questions answered in the background only read.
      prefs.comesBack &&
        toggles(
          tr("Answer hard questions in the background"),
          tr(
            "Say “take your time” or “get back to me”, or ask something hard, and keep working. The answer waits until the bar is free. It sees your screen once and can’t act. Stop cancels it.",
          ),
          prefs.comeBack,
          attempt((on) => set("comeBack", on)),
        ),
      // Off by default. Spoken with a voice on this computer.
      toggles(
        tr("Read answers aloud"),
        tr(
          "When you ask by voice, answers are spoken with a voice on this computer. Say stop or press Escape to stop it, or just start talking. Its own voice is ignored.",
        ),
        prefs.talkBack,
        attempt((on) => set("talkBack", on)),
      ),
      // Off by default. The ChatGPT sign-in only, through Codex's live voice.
      chat &&
        toggles(
          tr("Talk back and forth (preview)"),
          [
            tr(
              "A voice from ChatGPT talks with you, and Opensky does what you ask on screen, with the same questions and Stop. It uses your plan’s voice minutes, which are limited. When live voice isn’t available, regular voice takes over and the bar says so.",
            ),
            prefs.liveVoiceMinutes > 0 &&
              tr(
                "About {minutes} min used in the last 5 hours, counted on this computer.",
                { minutes: prefs.liveVoiceMinutes },
              ),
          ]
            .filter(Boolean)
            .join(" "),
          prefs.liveVoice,
          attempt((on) => set("liveVoice", on)),
        ),
      // Off by default. Only an AI that hears directly, and only where
      // Opensky’s own voice can be left out.
      prefs.canHearComputer &&
        (prefs.hears === "ai" || (chat && prefs.liveVoice)) &&
        toggles(
          tr("Hear this computer’s sound"),
          tr(
            "While voice is on, your AI also hears what this computer plays, like a video, a call or a game. Opensky’s own voice is left out. Nothing is heard when voice is off.",
          ),
          prefs.computerSound,
          attempt((on) => set("computerSound", on)),
        ),
      // Off by default. Only words turned into text on this computer.
      prefs.hears === "here" &&
        toggles(
          tr("Understand spoken corrections"),
          tr(
            "Say “no, I meant Slack” or “actually make it three” within a minute, and Opensky fixes what you just asked instead of starting over. English for now.",
          ),
          prefs.corrections,
          attempt((on) => set("corrections", on)),
        ),
      // Off by default. Only words turned into text on this computer.
      prefs.hears === "here" &&
        toggles(
          tr("Keep working when I ask for more"),
          tr(
            "While Opensky works on something, what you say next waits its turn instead of stopping it, up to three requests. Say stop, “instead …” or a correction to change course now. If a request fails or needs you, what’s waiting is dropped.",
          ),
          prefs.queue,
          attempt((on) => set("queue", on)),
        ),
      // Off by default. Only changes what the bar shows during a voice request.
      toggles(
        tr("Show the live bar"),
        tr(
          "While you talk to Opensky, the bar keeps showing that it hears you as it works, moves with its own voice when it reads an answer aloud, and has a button to mute the microphone without stopping.",
        ),
        prefs.liveBar,
        attempt((on) => set("liveBar", on)),
      ),
      // Off by default. Only what they ask to keep, after a yes each time.
      toggles(
        tr("Remember what I ask you to"),
        tr(
          "Say “remember that …”, “from now on …” or “forget that …”. Each change waits for your yes and goes into Instructions in Settings. Passwords, codes and card or ID numbers are never kept.",
        ),
        prefs.remembers,
        attempt((on) => set("remembers", on)),
      ),
      // Off by default. Only the words of the request, on this computer.
      toggles(
        tr("Offer to carry on after a restart"),
        tr(
          "If Opensky or your computer restarts in the middle of something, the bar asks whether to carry on. Until a request ends, its words are kept on this computer, never passwords, codes or card numbers.",
        ),
        prefs.resumeWork,
        attempt((on) => set("resumeWork", on)),
      ),
      // Off by default. Every command waits for a click on Allow.
      toggles(
        tr("Let the AI run commands"),
        tr(
          "With ChatGPT or an API key, the AI can ask to run a command in {shell} when that's quicker than the screen. You see the exact command and click Allow each time. Voice can't approve it.",
          { shell: prefs.shell },
        ),
        prefs.runCommands,
        attempt((on) => set("runCommands", on)),
      ),
      prefs.guidesFolder &&
        h(
          "p.tip",
          null,
          tr(
            "Add your own guides for apps as SKILL.md files in {folder}. Your AI reads one when a task needs it.",
            { folder: prefs.guidesFolder },
          ),
        ),
      // Their own Claude Code, with their own plan, can use this computer
      // through Opensky. Opensky never sees their Claude sign-in.
      toggles(
        tr("Let Claude Code use this computer"),
        tr(
          prefs.claudeCode
            ? "Your own Claude Code can look and act here, with the same reviews and Stop. Add Opensky to Claude Code once with this command."
            : "Off. Opensky never sees your Claude sign-in.",
        ),
        prefs.claudeCode,
        attempt((on) => set("claudeCode", on)),
      ),
      prefs.claudeCode &&
        h("input.find", {
          value: prefs.claudeCodeCommand,
          readOnly: true,
          "aria-label": tr("Command to add Opensky to Claude Code"),
          onfocus: (event) => event.target.select(),
        }),
    ];
  },
  models() {
    const list = h("div", null, tip(tr("Looking…")));
    const find = h("input.find", {
      placeholder: tr("Search models"),
      "aria-label": tr("Search models"),
    });
    sky.invoke("models").then(
      (models) => {
        find.oninput = () => {
          const query = find.value.trim().toLowerCase();
          const shown = models
            .filter((m) => m.id.toLowerCase().includes(query))
            .slice(0, 60);
          list.replaceChildren(
            shown.length
              ? choices(
                  tr("Model"),
                  shown.map((m) => ({
                    value: m.id,
                    title: modelName(m.id),
                    detail: modelName(m.id) === m.id ? "" : m.id,
                  })),
                  prefs.model,
                  attempt(async (id) => {
                    if (await connect(prefs.provider, id)) go("ai");
                  }),
                )
              : tip(
                  prefs.provider === "custom"
                    ? tr("Nothing found. Try another name.")
                    : tr("Nothing found. Only models that can see are listed."),
                ),
          );
        };
        find.oninput();
      },
      (error) => list.replaceChildren(tip(tr(reason(error)), "warn")),
    );
    return [find, list];
  },
  switch() {
    const setup = (step) => () => sky.invoke("openSetup", step).catch(fail);
    const variable = prefs.credentials.openrouter?.env;
    const router =
      variable &&
      !["openrouter", "routerlive"].includes(prefs.provider) &&
      opens(
        "OpenRouter",
        tr("Key from {variable}", { variable }),
        quietly(async () => {
          router.disabled = true;
          try {
            if (
              (await connect("openrouter", prefs.models.openrouter)) &&
              page === "switch"
            )
              go("ai");
          } finally {
            router.disabled = false;
          }
        }),
      );
    return [
      opens("ChatGPT", tr("Uses the plan you already have"), setup("chatgpt")),
      opens(
        tr("On {computer}", { computer: here() }),
        tr("Private and free. One 1.9 GB download."),
        setup("local"),
      ),
      router,
      opens(
        tr("API key"),
        tr("OpenAI, Google, OpenRouter, Vercel and more"),
        setup("key"),
      ),
      opens(
        tr("Your own server"),
        tr("On your network or online"),
        setup("server"),
      ),
      opens(
        "Antigravity",
        tr("Google’s own agy, with your Google AI plan"),
        setup("antigravity"),
      ),
      tip(tr("Your current AI stays connected until the new one works.")),
    ];
  },
  voice() {
    return [
      toggles(
        tr("Voice"),
        tr(prefs.voice ? "Say it instead of typing" : "You can still type"),
        prefs.voice,
        attempt((on) => set("voice", on)),
      ),
      section("language", tr("Language"), languageName(prefs.language)),
      prefs.voice &&
        toggles(
          tr("Start listening when Opensky opens"),
          prefs.hears === "ai" &&
            (followsWindow()
              ? tr(
                  "Your voice and the screen with the active window go to {service} until you stop. This can cost money.",
                  { service: tr(serviceName(prefs.provider)) },
                )
              : tr(
                  "Your voice and screen go to {service} until you stop. This can cost money.",
                  { service: tr(serviceName(prefs.provider)) },
                )),
          prefs.autoListen,
          attempt((on) => set("autoListen", on)),
        ),
      prefs.voice &&
        prefs.holdToTalkWorks &&
        toggles(
          tr("Hold the shortcut to talk"),
          tr("Let go to send. A quick press still listens until you pause."),
          prefs.holdToTalk,
          attempt((on) => set("holdToTalk", on)),
        ),
      hearing(),
      // Only ChatGPT with speech turned into text here can start early.
      prefs.voice &&
        prefs.provider === "chatgpt" &&
        prefs.hears === "here" &&
        toggles(
          tr("Ask ChatGPT before you finish talking"),
          tr(
            "When you pause, ChatGPT starts on what you said so far. Nothing runs until your words are final. Up to 2 tries per request, and each uses your ChatGPT plan.",
          ),
          prefs.askEarly,
          attempt((on) => set("askEarly", on)),
        ),
      // Off by default. Only words turned into text here can be checked.
      prefs.voice &&
        prefs.hears === "here" &&
        toggles(
          tr("Only act on speech meant for me"),
          tr(
            "Ignores speech to other people, storytelling, fillers and long talk that never asks for anything. Stop always works.",
          ),
          prefs.forMe,
          attempt((on) => set("forMe", on)),
        ),
      prefs.voice && prefs.hears === "here" && prefs.forMe && wakeWord(),
      prefs.voice && myVoice(),
      prefs.voice && soundWake(),
    ];
  },
  language() {
    const find = h("input.find", {
      placeholder: tr("Search {count} languages", {
        count: prefs.languages.length,
      }),
      "aria-label": tr("Search languages"),
    });
    const list = h("div");
    const all = [
      {
        value: "auto",
        title: tr("Automatic"),
        detail: tr("Switches as you do"),
        badge: tr("Suggested"),
      },
      ...prefs.languages.map((l) => ({
        value: l.id,
        title: l.native || l.label,
        detail:
          l.whisper === false && prefs.hears === "here"
            ? tr("Typing only")
            : l.native && l.native !== l.label
              ? l.label
              : "",
      })),
    ];
    find.oninput = () => {
      const query = find.value.trim().toLowerCase();
      const shown = all.filter(
        (l) =>
          // Some have no name on this computer. A search by code finds them.
          (query || l.title !== l.value) &&
          (l.value + " " + l.title + " " + l.detail)
            .toLowerCase()
            .includes(query),
      );
      list.replaceChildren(
        shown.length
          ? choices(
              tr("Language"),
              shown,
              prefs.language,
              attempt((id) => set("language", id)),
            )
          : tip(tr("No language with that name.")),
      );
    };
    find.oninput();
    return [find, list];
  },
  ask() {
    const never = prefs.reviewMode === "never";
    return [
      choices(
        tr("Ask before"),
        [
          {
            value: "matters",
            title: tr("Only when it matters"),
            detail: tr("Moving, sending, buying, deleting or recording."),
            badge: tr("Suggested"),
          },
          {
            value: "all",
            title: tr("Every click and keystroke"),
            detail: tr("Slower. You approve each step."),
          },
          {
            value: "never",
            title: tr("Never"),
            detail: tr("Opensky acts without checking with you."),
          },
        ],
        prefs.reviewMode,
        attempt((mode) => set("reviewMode", mode)),
      ),
      tip(
        tr(
          never
            ? "A wrong click could send, buy or delete something. Stop still works at any time."
            : "You can always say or press Stop.",
        ),
        never && "warn",
      ),
    ];
  },
  access() {
    return [
      ...accessRows().map((r) => r.node),
      tip(tr("The test stays on {computer}.", { computer: here() })),
      checkError && tip(tr("Stop the current task and check again.")),
      two(checkButton("Check my computer")),
    ];
  },
  checks() {
    return [
      ...checkResults.map(({ name, detail, ok, skipped }) =>
        row(
          tr(name),
          tr(detail),
          tr(skipped ? "Skipped" : ok ? "Ready" : "Check"),
          skipped ? "" : ok ? "ok" : "no",
        ),
      ),
      tip(
        tr("No typing, clicks or recording. Results stay on {computer}.", {
          computer: here(),
        }),
      ),
      checkError && tip(tr("Stop the current task and check again.")),
      two(checkButton("Check again")),
    ];
  },
  shortcut() {
    if (prefs.shortcutFixed)
      return [
        tip(
          tr(
            "Your desktop doesn’t let apps set this. Add a shortcut in its keyboard settings that opens Opensky.",
          ),
        ),
      ];
    return [
      caps(prefs.shortcutKeys),
      prefs.shortcutKeys.length
        ? tip(tr("Opens and hides Opensky from any app."))
        : tip(tr("Not set"), "warn"),
      two(btn("sec", tr("Change"), () => recordShortcut())),
    ];
  },
  more() {
    return [
      section(
        "commands",
        tr("What you can say"),
        tr("Quick commands that skip your AI"),
      ),
      section(
        "instructions",
        tr("Instructions"),
        tr("How Opensky should work with you"),
      ),
      prefs.screens?.length > 0 &&
        h(".lab", null, tr("Screen to share until you quit")),
      prefs.screens?.length > 0 &&
        choices(
          tr("Screen to share until you quit"),
          prefs.screens.map(({ id, main, label, width, height }, i) =>
            id === "auto"
              ? {
                  value: id,
                  title: tr("The screen I’m using"),
                  detail: tr("Follows the window you work in"),
                }
              : {
                  value: id,
                  // The first one in the list is the choice above.
                  title: main
                    ? tr("Main screen")
                    : tr("Screen {number}", { number: i }),
                  detail: [label, width + " × " + height]
                    .filter(Boolean)
                    .join(" · "),
                },
          ),
          prefs.screens.find((s) => s.selected)?.id,
          attempt((id) => set("workScreen", id)),
        ),
      // Linux shares the pointer, so movement there can pause a task.
      prefs.platform === "linux" &&
        row(
          tr("Pause when I move the mouse"),
          "",
          segments(
            tr("Pause when I move the mouse"),
            [
              ["sensitive", tr("Easily")],
              ["standard", tr("Normal")],
              ["controller", tr("Less")],
            ],
            prefs.pointerMode,
            attempt((mode) => set("pointerMode", mode)),
          ),
        ),
      (prefs.windowSupported || prefs.oneWindow) &&
        toggles(
          tr("One window only"),
          prefs.oneWindow
            ? tr(
                "Focus the window, open the bar with your shortcut and type “use this window”.",
              )
            : tr("Keep other windows out of view."),
          prefs.oneWindow,
          attempt((on) => set("oneWindow", on)),
        ),
      toggles(
        tr("Hide password managers"),
        tr(
          "Their windows are black in every picture your AI gets. Passwords in a web page or browser extension aren’t hidden.",
        ),
        prefs.hidePasswordManagers,
        attempt((on) => set("hidePasswordManagers", on)),
      ),
      choices(
        tr("Opensky’s pointer speed"),
        [
          {
            value: "slow",
            title: tr("Slow"),
            detail: tr("So you can follow along"),
          },
          { value: "balanced", title: tr("Balanced") },
          { value: "fast", title: tr("Fast") },
        ],
        prefs.cursorSpeed || "balanced",
        attempt((value) => set("cursorSpeed", value)),
      ),
      prefs.controlNames &&
        prefs.provider !== "minicpm" &&
        toggles(
          tr("Share button names"),
          tr("Helps your AI find things. Names can include private text."),
          prefs.shareControls,
          attempt((on) => set("shareControls", on)),
        ),
      section("updates", tr("Updates"), ""),
      opens(tr("Set up again"), "", () =>
        sky.invoke("openSetup", "welcome").catch(fail),
      ),
    ];
  },
  commands() {
    const own = prefs.languages.find((l) => l.id === prefs.language)?.examples;
    return [
      h(
        ".cmds",
        null,
        ...[
          ...(own && prefs.language !== "en"
            ? own.map((text) => ["“" + text + "”", ""])
            : []),
          ["“Scroll down”", "Any page"],
          ["“Open Calculator”", "Any app"],
          ["“Press Command A”", "Any keys"],
          ["“Type Hello”", "Where you’re typing"],
          ["“Show numbers”", "Then “Click 6”"],
          ["“Point to the Search button”", ""],
          ["“Take a screenshot”", "To the clipboard"],
          ["“Record 10”", "Seconds of video"],
        ].map(([say, what]) =>
          h("div", null, h("bdi", null, say), h("span", null, tr(what))),
        ),
      ),
      tip(tr("These happen right away, without your AI.")),
    ];
  },
  instructions() {
    const area = h("textarea.area", {
      "aria-label": tr("Instructions"),
      placeholder: tr("For example: use metric units, and keep emails short."),
      maxlength: 3000,
      dir: "auto",
    });
    area.value = prefs.preferences;
    return [
      area,
      tip(
        tr("Sent to {service} with your requests. Don’t put passwords here.", {
          service: tr(serviceName(prefs.provider)),
        }),
      ),
      two(
        btn(
          "pri",
          tr("Save"),
          quietly(async () => {
            await set("preferences", area.value);
            go("more");
          }),
        ),
      ),
    ];
  },
  updates() {
    return [
      row("Opensky " + prefs.version, prefs.updateProgress, ""),
      prefs.packaged &&
        toggles(
          tr(prefs.updatesItself ? "Update automatically" : "Check every day"),
          "",
          prefs.automaticUpdates,
          attempt((on) => set("automaticUpdates", on)),
        ),
      two(
        btn(
          "sec",
          tr("Check now"),
          quietly(() => sky.invoke("checkUpdates")),
        ),
      ),
    ];
  },
};
const titles = {
  ai: ["Your AI", "main"],
  models: ["More models", "ai"],
  switch: ["Switch AI", "ai"],
  voice: ["Voice", "main"],
  language: ["Language", "voice"],
  ask: ["Ask before", "main"],
  access: ["Access", "main"],
  checks: ["Computer check", "access"],
  shortcut: ["Shortcut", "main"],
  more: ["More", "main"],
  commands: ["What you can say", "more"],
  instructions: ["Instructions", "more"],
  updates: ["Updates", "more"],
};

let recording;
function stopRecording(action = "cancel") {
  if (!recording) return;
  recording = null;
  window.removeEventListener("keydown", onShortcutKey, true);
  // Leaving the page resumes the old shortcut. A change registers its own.
  if (action === "cancel") sky.invoke("shortcut", "cancel").catch(fail);
}
// Electron's names for the keys. The physical key counts, so the shortcut
// stays the same on every keyboard layout.
function keyOf({ code }) {
  if (code === "Space") return "Space";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  return {
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Enter: "Enter",
    Tab: "Tab",
  }[code];
}
function shortcutHint(retry = false) {
  if (prefs.platform !== "darwin")
    return tr("Use Ctrl or Alt with another key.");
  return retry
    ? tr("Hold Control, Option or Command and press another key with it.")
    : tr("Use Control, Option or Command with another key.");
}
async function onShortcutKey(event) {
  event.preventDefault();
  event.stopPropagation();
  if (event.code === "Escape") return go("shortcut");
  const key = keyOf(event);
  if (!key || event.repeat) return;
  const held = [
    event.metaKey && (prefs.platform === "darwin" ? "Command" : "Super"),
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
  ].filter(Boolean);
  stopRecording("change");
  const result = await sky
    .invoke("shortcut", "change", [...held, key].join("+"))
    .catch(() => ({ error: "unsaved" }));
  if (!result?.error) return go("shortcut");
  const owner =
    result.owner === "input"
      ? tr("switching keyboards")
      : result.owner === "system" || !result.owner
        ? ""
        : result.owner;
  let warning;
  if (result.error === "unsuitable") warning = shortcutHint(true);
  else if (result.error === "unsaved") warning = tr("That didn’t work");
  else
    warning = owner
      ? tr("{app} already uses this one. Pick another.", { app: owner })
      : tr("Another app already uses this one. Pick another.");
  draw1(
    "Shortcut",
    "shortcut",
    caps(result.keys || []),
    tip(warning, "warn"),
    two(
      btn(
        "sec",
        prefs.shortcutKeys.length
          ? tr("Keep {keys}", { keys: prefs.shortcutKeys.join(" ") })
          : tr("Cancel"),
        () => go("shortcut"),
      ),
      btn("pri", tr("Try again"), () => recordShortcut()),
    ),
  );
}
async function recordShortcut() {
  if (recording) return;
  const request = (recording = sky.invoke("shortcut", "record"));
  try {
    await request;
  } catch (error) {
    if (recording !== request) return;
    recording = null;
    return fail(error);
  }
  // Back or Close may already have cancelled this particular recording.
  if (recording !== request) return;
  const box = caps([], "rec");
  box.append(tr("Press the keys you want"));
  draw1(
    "Shortcut",
    "shortcut",
    box,
    tip(shortcutHint()),
    two(btn("sec", tr("Cancel"), () => go("shortcut"))),
  );
  window.addEventListener("keydown", onShortcutKey, true);
}

// Draw a page under its title. The main page keeps the bar on top instead.
function draw1(title, back, ...nodes) {
  const main = !title;
  panel.classList.toggle("paged", !main);
  $("settings").replaceChildren(
    ...(main
      ? []
      : [
          h(
            ".head",
            null,
            round("", tr("Back"), "back", () => go(back)),
            h(
              "span",
              { role: "heading", "aria-level": "1", tabindex: "-1" },
              tr(title),
            ),
            round("", tr("Close"), "close", closeSettings),
          ),
        ]),
    ...nodes.flat().filter(Boolean),
  );
}
const positions = new Map();
function go(next) {
  navigation++;
  checkError = false;
  stopRecording();
  const settings = $("settings");
  const from = page;
  const [title, back] = titles[next] || [];
  if (back === from) positions.set(from, settings.scrollTop);
  page = next;
  draw1(title, back, pages[next]());
  // Fit the page with or without the command bar before scrollTop is clamped.
  refresh();
  const opener = settings.querySelector(`[data-page="${from}"]`);
  if (opener) {
    opener.focus({ preventScroll: true });
    // scrollIntoView can move the whole document while the native window
    // is growing. Only scroll Settings, keeping the row in the visible area.
    const view = settings.getBoundingClientRect();
    const row = opener.getBoundingClientRect();
    const first = Math.ceil(settings.scrollTop + row.bottom - view.bottom);
    const last = Math.floor(settings.scrollTop + row.top - view.top);
    const saved = positions.get(next) ?? 0;
    settings.scrollTop = Math.min(last, Math.max(first, saved));
    return;
  }
  settings.scrollTop = 0;
  // Start at the search field or the title, so Tab reaches the controls next.
  if (next !== "main")
    settings.querySelector("input.find, [role=heading]").focus();
}
function openSettings(next = "main") {
  if (prefs?.wayland) return;
  closeSheet();
  positions.clear();
  page = "";
  $("settings").hidden = false;
  go(Object.hasOwn(pages, next) ? next : "main");
}
function closeSettings() {
  navigation++;
  checkResults = [];
  stopRecording();
  $("settings").hidden = true;
  $("settings").replaceChildren();
  panel.classList.remove("paged");
  page = "";
  refresh();
  input.focus();
}
function settingsBack() {
  const back = titles[page]?.[1];
  if (back) go(back);
  else closeSettings();
}
// Draw the open page again when something changed, but keep the place, what
// is being typed and the focused control.
function applyPrefs(next) {
  prefs = next;
  standby();
  input.lang = prefs.language === "auto" ? "" : prefs.language;
  refresh();
  if (
    !page ||
    recording ||
    ["instructions", "models", "language"].includes(page)
  )
    return;
  const top = $("settings").scrollTop;
  const list = () => [...$("settings").querySelectorAll("button, input")];
  const at = list().indexOf(document.activeElement);
  const [title, back] = titles[page] || [];
  draw1(title, back, pages[page]());
  $("settings").scrollTop = top;
  list()[at]?.focus({ preventScroll: true });
}

$("gear").onclick = () =>
  $("settings").hidden ? openSettings() : closeSettings();
// Clicking anywhere else closes Settings, in the bar or in another app. Not
// while that would lose something: text that isn't saved, keys being recorded
// or a permission people are turning on in the system's own settings.
function leaveSettings() {
  if (
    $("settings").hidden ||
    recording ||
    (checking && ["access", "checks"].includes(page))
  )
    return;
  const area = $("settings").querySelector("textarea");
  if (area && area.value !== prefs.preferences) return;
  if (page === "access" && accessRows().some((r) => r.off)) return;
  closeSettings();
}
window.addEventListener("blur", leaveSettings);
panel.addEventListener("pointerdown", ({ target }) => {
  if (!$("settings").contains(target) && !$("gear").contains(target))
    leaveSettings();
});
sky
  .invoke("settings")
  .then(async (saved) => {
    setPlatform(saved.platform);
    setUiLanguage(saved.locale);
    applyPrefs(saved);
    // A login launch stays quiet: no microphone, screen or ChatGPT process
    // until the bar is opened and the person asks.
    if (
      !saved.wayland &&
      !saved.startedAtLogin &&
      saved.onboarded &&
      !saved.autoListen &&
      saved.provider === "chatgpt"
    )
      sky.send("warm");
    settled = true;
    offer();
    await listenOnOpen();
  })
  .catch(fail);
