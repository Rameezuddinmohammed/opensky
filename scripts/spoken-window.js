// The real app on a real desktop, with real clicks by a pretend person. Only the
// speech server and the AI are stand-ins, and the microphone plays a tone. It
// moves the mouse and types, so it refuses to run anywhere but on a fresh hosted
// test machine, or on your own PC through scripts/check-on-my-pc.js, which
// warns first and gives you time to cancel.
const env = process.env;
const onMyPc = env.OPENSKY_ON_MY_PC === "1";
if (
  !onMyPc &&
  (env.GITHUB_ACTIONS !== "true" || env.RUNNER_ENVIRONMENT !== "github-hosted")
)
  throw Error("This check moves the mouse. It only runs on a hosted machine.");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const {
  app,
  BrowserWindow,
  desktopCapturer,
  nativeImage,
  screen,
} = require("electron");

const profile = process.argv[2];
const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const linux = process.platform === "linux";
app.setPath("userData", path.join(profile, "opensky"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
app.getPreferredSystemLanguages = () => ["en-US"];
env.OPENSKY_CUSTOM_API_KEY = "synthetic";
env.OPENSKY_CUSTOM_BASE_URL = "https://gateway.example.com/v1/";
env.OPENSKY_WHISPER_PORT = "8178";
fs.writeFileSync(
  path.join(app.getPath("userData"), "preferences.json"),
  JSON.stringify({
    onboarded: true,
    provider: "custom",
    models: { custom: "@org/vision" },
    customBaseUrl: "https://gateway.example.com/v1",
    voice: true,
    autoListen: false,
    reviewMode: "never",
    automaticUpdates: false,
    // Commands still ask every time. The person clicks Allow below.
    runCommands: true,
  }),
);

// A plain white X11 window with a class name. It says where it ended up.
const x11Fixture = String.raw`
import os, sys
from Xlib import X, Xatom, display
d = display.Display(); s = d.screen(); root = s.root
name = sys.argv[1]; x, y, w, h = map(int, sys.argv[2:6])
win = root.create_window(x, y, w, h, 0, s.root_depth, X.InputOutput, X.CopyFromParent,
    background_pixel=s.white_pixel, event_mask=X.StructureNotifyMask | X.ExposureMask)
win.set_wm_class(name.lower(), name)
win.set_wm_name(name)
win.set_wm_normal_hints(flags=3, x=x, y=y, width=w, height=h)
win.change_property(d.intern_atom('_NET_WM_PID'), Xatom.CARDINAL, 32, [os.getpid()])
win.map(); d.sync()
while d.next_event().type != X.MapNotify:
    pass
import time; time.sleep(0.4)
at = win.translate_coords(root, 0, 0)
print('READY {"x":%d,"y":%d,"width":%d,"height":%d}' % (-at.x, -at.y, w, h), flush=True)
sys.stdin.read()
`;
let lastPicture;
const started = performance.now();
const events = [];
const log = (...parts) =>
  events.push([Math.round(performance.now() - started), ...parts].join(" "));
const stop = (code) => {
  if (code) console.error(events.join("\n"));
  apps?.kill();
  app.exit(code);
};
let apps;
setTimeout(() => {
  console.error("Timed out");
  stop(1);
}, 300000).unref();

// What the person says, and what the AI does for it. `seen` is the shape of the
// last picture it got.
let words = "";
let steps;
// The AI sends the same call twice in one reply.
let twice = false;
let seen;
let asked = 0;
let thinks = 900;
// What goes wrong with the AI: a rejected key, no network, or nothing.
let trouble;
let cancelled = 0;
// What Opensky sent back for the AI's last step, and what it was told.
let lastResult = "";
let instructions = "";
globalThis.fetch = async (address, options) => {
  const url = String(address);
  if (url.endsWith("/health")) return Response.json({ status: "ok" });
  if (url.endsWith("/inference")) {
    await wait(200);
    return Response.json({ text: "Fill in the greeting" });
  }
  assert(url.endsWith("/chat/completions"), "Unexpected address");
  asked++;
  log("the AI is asked");
  if (trouble === "offline")
    throw Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(Error("getaddrinfo ENOTFOUND"), {
        code: "ENOTFOUND",
      }),
    });
  if (trouble === "key")
    return Response.json(
      {
        error: {
          message: "Incorrect API key provided",
          code: "invalid_api_key",
        },
      },
      { status: 401 },
    );
  // Stop must reach the request itself, or a slow AI keeps working.
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, thinks);
    options.signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        cancelled++;
        log("the AI request is cancelled");
        reject(options.signal.reason ?? Error("Aborted"));
      },
      { once: true },
    );
  });
  const sent = JSON.parse(options.body).messages;
  lastResult = sent.findLast?.((m) => m.role === "tool")?.content ?? "";
  instructions = JSON.stringify(sent[0]?.content ?? "");
  const { content } = sent.at(-1);
  // It decides the same again when nothing was sent, or when the text wasn't.
  const unsent = /was not sent|Click the box/.test(lastResult);
  if (/^Not sent\. Send one call/.test(lastResult))
    log("the AI hears its second call wasn't sent");
  if (unsent)
    log("the AI hears that something wasn't sent: " + lastResult.slice(0, 300));
  const done =
    !unsent && content.some?.(({ text }) => text?.startsWith("Updated"));
  const picture = content.find?.(({ image_url }) => image_url)?.image_url.url;
  lastPicture = picture;
  const { width, height } = nativeImage.createFromDataURL(picture).getSize();
  seen = width / height;
  const call = {
    id: "call-" + asked,
    type: "function",
    function: {
      name: "desktop",
      arguments: JSON.stringify({
        steps: steps ?? [{ action: "type", text: words, effect: "none" }],
      }),
    },
  };
  return Response.json({
    choices: [
      {
        message: done
          ? { role: "assistant", content: "Done." }
          : {
              role: "assistant",
              tool_calls: twice
                ? [call, { ...call, id: call.id + "b" }]
                : [call],
            },
      },
    ],
  });
};
require("../app/main");

const driver = linux ? null : require("../app/native");
const xdotool = (...args) =>
  execFileSync("xdotool", args.map(String), { encoding: "utf8" }).trim();
const person = {
  move(point) {
    if (linux) return xdotool("mousemove", point.x, point.y);
    driver.move(windows ? screen.dipToScreenPoint(point) : point);
  },
  async click(point) {
    this.move(point);
    await wait(60);
    log("click at", point.x, point.y);
    if (linux) return xdotool("click", 1);
    driver.click(windows ? screen.dipToScreenPoint(point) : point, "left", 1);
  },
};
const { frontApp } = require("../app/controls/front");
const front = () =>
  linux
    ? xdotool("getwindowfocus", "-f", "getwindowname")
    : JSON.stringify(frontApp());

async function verify() {
  let bar;
  const until = async (check, what, limit = 8000) => {
    const end = performance.now() + limit;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (performance.now() > end) throw Error("Timed out waiting for " + what);
      await wait(20);
    }
  };
  bar = await until(
    () =>
      BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith("bar.html"),
      ),
    "the bar",
  );
  const run = (code) => bar.webContents.executeJavaScript(code, true);
  const ended = [];
  const statuses = [];
  const send = bar.webContents.send.bind(bar.webContents);
  bar.webContents.send = (channel, name, data) => {
    if (["end", "status", "listening"].includes(name))
      log("bar", name, JSON.stringify(data) ?? "");
    if (name === "status") statuses.push(String(data));
    if (name === "end") ended.push(data);
    return send(channel, name, data);
  };
  for (const name of ["focus", "blur"]) bar.on(name, () => log("bar", name));
  // What the bar itself reports, so a failure here can be read in the log.
  bar.webContents.on("console-message", (event) =>
    log("bar console", event.level, event.message),
  );
  process.on("uncaughtException", (e) => log("main error", e?.stack || e));
  await until(
    () => run('typeof prefs === "object" && !!prefs?.configured'),
    "settings",
  ).catch(async (e) => {
    log(
      "bar state",
      await run(
        'JSON.stringify({ prefs: typeof prefs === "object" ? Object.keys(prefs || {}).length : typeof prefs, configured: globalThis.prefs?.configured, mode: typeof mode === "string" ? mode : null })',
      ).catch((err) => String(err)),
    );
    for (const win of BrowserWindow.getAllWindows())
      log("window", win.webContents.getURL(), win.isVisible());
    throw e;
  });
  // A tone stands in for a voice.
  await run(`(() => {
    const source = new AudioContext();
    const out = source.createMediaStreamDestination();
    const tone = source.createOscillator();
    globalThis.voiceLevel = source.createGain();
    tone.frequency.value = 300;
    voiceLevel.gain.value = 0;
    // A voice rises and falls about four times a second, one syllable at a
    // time. A tone that never moves is what a fan sounds like, and Opensky
    // takes a second of that for the room.
    const syllables = source.createGain();
    syllables.gain.value = 0.55;
    const beat = source.createOscillator();
    beat.frequency.value = 4;
    const depth = source.createGain();
    depth.gain.value = 0.45;
    beat.connect(depth).connect(syllables.gain);
    beat.start();
    tone.connect(syllables).connect(voiceLevel).connect(out);
    tone.start();
    navigator.mediaDevices.getUserMedia = async () => {
      await source.resume();
      return out.stream.clone();
    };
  })()`);

  const orders = path.join(profile, "orders");
  apps = spawn(
    process.execPath,
    [
      ...(linux ? ["--no-sandbox"] : []),
      path.join(__dirname, "spoken-window-apps.js"),
      path.join(profile, "apps"),
      orders,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  let answer;
  apps.stdout.setEncoding("utf8").on("data", (text) => {
    for (const line of text.split("\n"))
      if (line.startsWith("APPS ")) answer = JSON.parse(line.slice(5));
  });
  const tell = (order) => fs.appendFileSync(orders, order + "\n");
  await until(() => answer?.ready, "the other app", 20000);
  // Electron calls a window visible before a slow window manager shows it. A
  // click before that goes to whatever is there instead.
  if (linux) {
    const id = String(bar.getNativeWindowHandle().readUInt32LE());
    const shown = () => {
      try {
        return xdotool("search", "--onlyvisible", "--name", "").split("\n");
      } catch {
        return [];
      }
    };
    await until(() => shown().includes(id), "the bar on screen", 20000);
  }
  await wait(500);

  let editor = { x: 200, y: 460 };
  const other = { x: 660, y: 460 };
  const button = async (id) => {
    const at = await until(
      () =>
        run(`(() => {
          const r = document.getElementById("${id}").getBoundingClientRect();
          return r.width && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`),
      id,
    );
    const { x, y } = bar.getBounds();
    return { x: Math.round(x + at.x), y: Math.round(y + at.y) };
  };
  // A part of the bar without a button.
  const middle = () => {
    const { x, y } = bar.getBounds();
    return { x: x + 60, y: y + 21 };
  };
  const speak = async (ms = 700) => {
    log("speaks");
    await run("voiceLevel.gain.value = 0.6; 0");
    await wait(ms);
    await run("voiceLevel.gain.value = 0; 0");
    log("is quiet");
  };
  const quiet = async () => {
    await run('sky.send("stop")');
    await wait(300);
    await run('reset(); closeSheet(); show("idle"); 0');
    await wait(200);
  };
  const listen = async (from = editor) => {
    await quiet();
    await person.click(from);
    await wait(500);
    await person.click(await button("go"));
    await until(
      () => run('voice && audioReady && mode === "listening"'),
      "the microphone",
    );
    await wait(300);
  };
  const thinking = async () => {
    const before = asked;
    await speak();
    await until(() => asked > before, "a question to the AI");
  };
  const type = (text) =>
    run(
      `input.value = ${JSON.stringify(text)}; refresh(); document.getElementById("command").requestSubmit(); 0`,
    );

  const failures = [];
  let shots = 0;
  const proof = async (name, took, problem) => {
    fs.mkdirSync(env.OPENSKY_PROOF, { recursive: true });
    const file = (end) =>
      path.join(
        env.OPENSKY_PROOF,
        String(++shots).padStart(2, "0") +
          "-" +
          name.replace(/[^a-z0-9]+/gi, "-").slice(0, 60) +
          end,
      );
    try {
      const { size } = screen.getPrimaryDisplay();
      const [first] = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: size,
      });
      if (first) fs.writeFileSync(file(".png"), first.thumbnail.toPNG());
    } catch (error) {
      console.log("     no screenshot: " + error.message);
    }
    fs.appendFileSync(
      path.join(env.OPENSKY_PROOF, "scenarios.jsonl"),
      JSON.stringify({ name, ok: !problem, ms: took, events }) + "\n",
    );
  };
  // `text` is what the editor must have in the end, and `ends` how it ended.
  const scenario = async (
    name,
    { ends = "done", text = words, typed = "", count = 0 },
    act,
  ) => {
    if (env.SPOKEN_ONLY && !name.includes(env.SPOKEN_ONLY)) return;
    ended.length = events.length = 0;
    answer = undefined;
    tell("clear");
    let problem;
    const from = performance.now();
    try {
      await act();
      await until(() => ended.length, "an end", 15000);
      await wait(200);
      tell("read");
      await until(() => answer, "the text");
      const got = { ends: ended.at(-1).kind, ...answer };
      assert.deepEqual(got, { ends, editor: text, other: typed, count });
    } catch (error) {
      problem = error;
    }
    const took = Math.round(performance.now() - from);
    console.log(problem ? "FAIL" : "ok  ", name, `(${took} ms)`);
    // Proof for a person: the screen at the end, the timeline and the time.
    if (env.OPENSKY_PROOF) await proof(name, took, problem);
    if (problem) {
      failures.push(name);
      console.log("     " + problem.message.replaceAll("\n", "\n     "));
      console.log("     in front: " + front());
      console.log("     " + events.join("\n     "));
    }
    thinks = 900;
  };

  words = "hello";
  await scenario(
    "a spoken request types in the window in use",
    {},
    async () => {
      await listen();
      await speak();
    },
  );
  await scenario("clicking the bar before speaking", {}, async () => {
    await listen();
    await person.click(middle());
    await wait(400);
    await speak();
  });
  words = "5";
  await scenario("clicking the bar while speaking", {}, async () => {
    await listen();
    const said = speak(1200);
    await wait(500);
    await person.click(middle());
    await said;
  });
  words = "See you at 5 tomorrow";
  await scenario("clicking the bar right after speaking", {}, async () => {
    await listen();
    await speak();
    await wait(150);
    await person.click(middle());
  });
  await scenario("moving the mouse all the time", {}, async () => {
    await listen();
    let going = true;
    const hand = (async () => {
      for (let i = 0; going; i++) {
        person.move({ x: 300 + (i % 40) * 5, y: 420 + (i % 7) * 9 });
        await wait(25);
      }
    })();
    try {
      await speak();
      await until(() => ended.length, "an end", 15000);
    } finally {
      going = false;
      await hand;
    }
  });
  words = "hello";
  await scenario(
    "a second request right after the first",
    { text: "hellohello" },
    async () => {
      await listen();
      await speak();
      await until(() => ended.length, "the first end");
      ended.length = 0;
      await speak();
    },
  );
  // An AI clicks a box to be sure, also when it's selected already.
  const { bounds: around } = screen.getPrimaryDisplay();
  steps = [
    {
      action: "click",
      x: ((editor.x - around.x) * 1000) / around.width,
      y: ((editor.y - around.y) * 1000) / around.height,
      effect: "none",
    },
    { action: "type", text: words, effect: "none" },
  ];
  await scenario("a click into the box that has the keyboard", {}, async () => {
    await listen();
    await speak();
  });
  // They go on to the button with Tab, and the place of the click looks the same.
  // The text must not follow them there. The AI looks again and clicks the box
  // once more.
  if (linux)
    await scenario("pressing a key right after such a click", {}, async () => {
      await listen();
      await thinking();
      const first = asked;
      const there = `x:${editor.x} y:${editor.y} `;
      await until(
        () => xdotool("getmouselocation").startsWith(there),
        "Opensky's click",
      );
      await wait(150);
      xdotool("key", "Tab");
      await until(() => ended.length, "an end", 20000);
      assert(asked - first > 1, "It typed without looking again");
    });
  steps = undefined;
  tell("move");
  await scenario("something else that keeps moving", {}, async () => {
    await listen();
    await speak();
  });
  await scenario("typing a request right after Stop", {}, async () => {
    await quiet();
    await person.click(editor);
    await wait(300);
    await person.click(middle());
    await wait(200);
    await type("Fill in the greeting");
  });
  tell("still");
  if (windows)
    await scenario("opening it from the taskbar", {}, async () => {
      await quiet();
      await person.click(editor);
      await wait(400);
      const user = require("koffi").load("user32.dll");
      driver.focus(
        user.func("void *FindWindowW(str16, str16)")("Shell_TrayWnd", null),
      );
      await wait(400);
      bar.hide();
      app.emit("second-instance", {}, ["opensky"], profile, {
        waylandOnly: false,
      });
      await until(() => bar.isVisible(), "the bar again");
      await wait(300);
      await type("Fill in the greeting");
    });
  // The person really takes over. Nothing may be typed anywhere.
  for (const at of [100, 500])
    await scenario(
      `choosing another window ${at} ms into the work`,
      { ends: "notice", text: "" },
      async () => {
        thinks = 1200;
        await listen();
        await thinking();
        await wait(at);
        await person.click(other);
      },
    );
  await scenario(
    "clicking the bar during the work",
    { ends: "paused", text: "" },
    async () => {
      thinks = 2500;
      await listen();
      await thinking();
      await until(() => bar.isVisible(), "the bar with Stop");
      await wait(300);
      await person.click(middle());
    },
  );
  // What the AI saw changes once while it's thinking, and nobody did that.
  const tint = async () => {
    thinks = 1200;
    await listen();
    await thinking();
    await wait(300);
    tell("tint");
  };
  await scenario("a text box that changes once during the work", {}, tint);
  const main = screen.getPrimaryDisplay();
  const clickAt = (at, { bounds }) => [
    {
      action: "click",
      x: ((at.x - bounds.x) * 1000) / bounds.width,
      y: ((at.y - bounds.y) * 1000) / bounds.height,
      text: "Count",
      effect: "none",
    },
  ];
  const count = async () => {
    answer = undefined;
    tell("where");
    return until(() => answer, "the button");
  };
  steps = clickAt(await count(), main);
  await scenario(
    "a button that changes once during the work",
    { text: "", count: 1 },
    tint,
  );
  // Where nothing ever stands still, no picture is like the one before.
  for (const [kind, name] of [
    ["waves", "on a page that never stands still"],
    // Without a name, a button that never looks the same isn't clicked.
    ...(linux
      ? []
      : [
          ["glow", "that glows"],
          ["glass", "that the page shows through"],
        ]),
  ]) {
    tell("animate " + kind);
    await wait(300);
    steps = clickAt(await count(), main);
    await scenario("a button " + name, { text: "", count: 1 }, async () => {
      await listen();
      await speak();
    });
    // On Linux, only its own click tells Opensky where the text goes, and Enter
    // after it.
    const box = clickAt(editor, main);
    delete box[0].text;
    const text = { action: "type", text: words, effect: "none" };
    const line = { action: "press", text: "enter", effect: "none" };
    steps = linux ? [...box, text, line] : undefined;
    const typed = linux ? { text: words + "\n" } : {};
    if (kind !== "glow")
      await scenario("a text box " + name, typed, async () => {
        await listen();
        await speak();
      });
    if (linux) {
      // They press it once Opensky has looked at its click, during these two
      // seconds.
      const pauses = Array(5).fill({ action: "wait", effect: "none" });
      steps = [...box, ...pauses, text];
      // Tab goes on to the button, and the page hides that. The text may only
      // follow after the AI has looked again and clicked the box once more.
      await scenario("pressing a key before the text " + name, {}, async () => {
        await listen();
        await thinking();
        const first = asked;
        const there = `x:${editor.x} y:${editor.y} `;
        await until(
          () => xdotool("getmouselocation").startsWith(there),
          "Opensky's click",
        );
        await wait(1700);
        xdotool("key", "Tab");
        await until(() => ended.length, "an end", 20000);
        assert(asked - first > 1, "It typed without looking again");
      });
    }
    steps = undefined;
  }
  tell("animate");
  const second = screen.getAllDisplays().find((d) => d.id !== main.id);
  if (env.SCREENS === "2") assert(second, "There's no second screen");
  if (second) {
    const { bounds } = second;
    const shape = (display) => display.bounds.width / display.bounds.height;
    const shows = (display) =>
      alike ||
      assert(
        Math.abs(seen - shape(display)) < 0.02,
        `The picture is ${seen}, and the screen ${shape(display)}`,
      );
    // A hosted machine gets two screens of different shapes, so the picture
    // shows which one it saw. Two alike on a real desk can't tell that apart.
    const alike = Math.abs(shape(main) - shape(second)) <= 0.1;
    if (!onMyPc) assert(!alike, "They look the same");
    const corner = { x: bounds.x + 140, y: bounds.y + 160 };
    tell(`place ${corner.x} ${corner.y}`);
    await wait(500);
    editor = { x: corner.x + 180, y: corner.y + 160 };
    words = "hello";
    await scenario("a window on the other screen", {}, async () => {
      await listen();
      await speak();
      await until(() => ended.length, "an end", 15000);
      shows(second);
    });
    // The bar opens there too, at its own size. A higher window would take
    // clicks below the bar.
    await scenario("the bar on the other screen", {}, async () => {
      await quiet();
      await person.click(editor);
      await wait(300);
      bar.hide();
      app.emit("second-instance", {}, ["opensky"], profile, {
        waylandOnly: false,
      });
      await until(() => bar.isVisible(), "the bar again");
      await wait(300);
      const { x, height } = bar.getBounds();
      assert(x >= bounds.x && x < bounds.x + bounds.width, "It's elsewhere");
      assert(height <= 43, `It's ${height} high`);
      await type("Fill in the greeting");
    });
    steps = clickAt(await count(), second);
    await scenario(
      "a click on the other screen",
      { text: "", count: 1 },
      async () => {
        await listen();
        await speak();
        await until(() => ended.length, "an end", 15000);
        shows(second);
      },
    );
    steps = undefined;
    await scenario(
      "back to a window on the main screen",
      { text: "", typed: words },
      async () => {
        await listen(other);
        await speak();
        await until(() => ended.length, "an end", 15000);
        shows(main);
      },
    );
    // They go on with something else on the main screen while it works.
    await scenario(
      "choosing a window on the other screen during the work",
      { ends: "notice", text: "" },
      async () => {
        thinks = 1200;
        await listen();
        await thinking();
        await wait(100);
        await person.click(other);
      },
    );
  }
  // When the AI fails, the person hears why, nothing is typed, and the next
  // request works.
  for (const [what, name] of [
    ["key", "a rejected key"],
    ["offline", "no network"],
  ]) {
    trouble = what;
    await scenario(
      name + " types nothing",
      { ends: "notice", text: "" },
      async () => {
        await listen();
        await speak();
      },
    );
    trouble = undefined;
    await scenario("a request after " + name, {}, async () => {
      await listen();
      await speak();
    });
  }
  await scenario("Stop while the AI is slow, then ask again", {}, async () => {
    thinks = 60000;
    const before = cancelled;
    await listen();
    await thinking();
    await until(() => bar.isVisible(), "the bar with Stop");
    await wait(300);
    await person.click(await button("stop"));
    await until(() => cancelled > before, "the request cancelled", 3000);
    thinks = 900;
    await wait(300);
    // The click on Stop also lands on the bar, which can end the request as
    // “You took over” before Stop arrives. Either way it ended; only the new
    // request's ending counts here.
    ended.length = 0;
    await type("Fill in the greeting");
  });
  // A plan shows on the bar while its steps run.
  steps = [
    {
      action: "plan",
      text: "Find the greeting box\nType the greeting",
      effect: "none",
    },
    { action: "type", text: words, effect: "none" },
  ];
  await scenario("a plan shows on the bar", {}, async () => {
    statuses.length = 0;
    await listen();
    await speak();
    await until(
      () => statuses.some((line) => line.startsWith("Step 1 of 2")),
      "the plan on the bar",
    );
  });
  // A guide is read without touching the screen.
  steps = [{ action: "guide", text: "word", effect: "none" }];
  await scenario(
    "the AI reads a guide",
    { ends: "reply", text: "" },
    async () => {
      await listen();
      await speak();
      await until(() => ended.length, "an end", 15000);
      assert.match(lastResult, /^Guide “word”, from Opensky/);
      assert.match(instructions, /run step/);
    },
  );
  // A command waits for a real click on Allow, then its output goes back.
  const command = windows
    ? "Write-Output ('opensky' + '-ran')"
    : "printf 'opensky-%s\\n' ran";
  const review = () =>
    until(
      () =>
        BrowserWindow.getAllWindows().find(
          (win) =>
            win.webContents.getURL().endsWith("/review.html") &&
            win.isVisible(),
        ),
      "the question",
    );
  const press = async (panel, id) => {
    const at = await until(
      () =>
        panel.webContents.executeJavaScript(
          `(() => {
            const b = document.getElementById("${id}");
            const r = b.getBoundingClientRect();
            return !b.disabled && r.width && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          })()`,
        ),
      id,
    );
    await wait(500);
    const { x, y } = panel.getBounds();
    await person.click({ x: Math.round(x + at.x), y: Math.round(y + at.y) });
  };
  steps = [{ action: "run", text: command, effect: "run" }];
  await scenario(
    "a command runs after a click on Allow",
    { ends: "reply", text: "" },
    async () => {
      lastResult = "";
      await listen();
      await speak();
      const panel = await review();
      assert.equal(
        await panel.webContents.executeJavaScript(
          'document.getElementById("title").textContent',
        ),
        "Run this command?",
      );
      assert(
        (
          await panel.webContents.executeJavaScript(
            'document.getElementById("details").textContent',
          )
        ).startsWith(command),
      );
      await press(panel, "allow");
      await until(() => ended.length, "an end", 15000);
      assert.match(lastResult, /^Exit code 0\.[\s\S]*opensky-ran/);
    },
  );
  await scenario(
    "a command doesn't run when they say no",
    { ends: "notice", text: "" },
    async () => {
      lastResult = "";
      await listen();
      await speak();
      await press(await review(), "cancel");
      await until(() => ended.length, "an end", 15000);
      assert.doesNotMatch(lastResult, /opensky-ran/);
    },
  );
  // A drawing they asked to keep stays after the request, until they clear it.
  const overlayWindow = () =>
    BrowserWindow.getAllWindows().find((win) =>
      win.webContents.getURL().endsWith("overlay.html"),
    );
  const kept = () =>
    overlayWindow().webContents.executeJavaScript(
      'document.querySelectorAll(".kept").length',
    );
  steps = [
    {
      action: "circle",
      x: 400,
      y: 400,
      w: 200,
      h: 120,
      keep: true,
      effect: "none",
    },
    {
      action: "arrow",
      x: 300,
      y: 700,
      w: 150,
      h: -180,
      keep: true,
      effect: "none",
    },
    { action: "type", text: words, effect: "none" },
  ];
  await scenario("a kept drawing stays after the request", {}, async () => {
    await listen();
    await speak();
    await until(() => ended.length, "an end", 15000);
    // Longer than the seven seconds other marks stay for.
    await wait(7500);
    assert.equal(await kept(), 2);
    assert(overlayWindow().isVisible(), "The drawing is hidden");
  });
  steps = undefined;
  await scenario("clear the drawing removes it", { text: "" }, async () => {
    await quiet();
    await type("clear the drawing");
    await until(() => ended.length, "an end", 15000);
    assert.equal(await kept(), 0);
  });
  // Dictation starts by name and says why when it can't run here.
  await scenario(
    "start dictation is understood, not sent to the AI",
    { ends: "note", text: "" },
    async () => {
      const before = asked;
      await quiet();
      await type("start dictation");
      await until(() => ended.length, "an end", 15000);
      assert.equal(asked, before, "It asked the AI");
    },
  );
  await quiet();
  steps = undefined;
  // Two calls in one reply: the first runs once, and the AI hears the second
  // wasn't sent, so the text is typed once and not twice.
  twice = true;
  await scenario("two calls at once run only the first", {}, async () => {
    await listen();
    await speak();
    await until(() => ended.length, "an end", 15000);
    assert(
      events.some((e) => e.includes("second call wasn't sent")),
      "The AI never heard that the second call wasn't sent",
    );
  });
  twice = false;
  // A password manager's window is black in the picture the AI gets. Another
  // window just like it isn't. Mac apps are known by their bundle, which a
  // check can't fake, so it runs on Windows and Linux.
  if (!mac) {
    const place = screen.getDisplayNearestPoint(editor);
    const area = place.workArea;
    const fixtures = [];
    const open = (name, x, y) =>
      new Promise((resolve, reject) => {
        const [w, h] = [260, 150];
        let child;
        if (linux) {
          child = spawn(
            "python3",
            ["-I", "-c", x11Fixture, name, x, y, w, h].map(String),
            { stdio: ["pipe", "pipe", "inherit"] },
          );
        } else {
          const exe = path.join(path.dirname(process.execPath), name + ".exe");
          fs.rmSync(exe, { force: true });
          fs.linkSync(process.execPath, exe);
          fixtures.push(() => fs.rmSync(exe, { force: true }));
          child = spawn(
            exe,
            [path.join(__dirname, "private-window-fixture.js"), x, y, w, h].map(
              String,
            ),
            { stdio: ["pipe", "pipe", "inherit"] },
          );
        }
        fixtures.unshift(() => child.stdin.end());
        const timer = setTimeout(
          () => reject(Error("The " + name + " window didn't open")),
          15000,
        );
        child.stdout.setEncoding("utf8").on("data", (text) => {
          const line = text.split("\n").find((l) => l.startsWith("READY "));
          if (!line) return;
          clearTimeout(timer);
          resolve(JSON.parse(line.slice(6)));
        });
        child.on("error", reject);
      });
    // The shade of the middle of a window in the picture, 0 black, 255 white.
    const shade = (picture, frame) => {
      const image = nativeImage.createFromDataURL(picture);
      const { width, height } = image.getSize();
      const pixels = image.toBitmap();
      const b = place.bounds;
      let sum = 0,
        count = 0;
      for (let i = -4; i <= 4; i++)
        for (let j = -4; j <= 4; j++) {
          const px = Math.round(
            ((frame.x + frame.width / 2 - b.x) / b.width) * width + i * 3,
          );
          const py = Math.round(
            ((frame.y + frame.height / 2 - b.y) / b.height) * height + j * 3,
          );
          const at = (py * width + px) * 4;
          sum += (pixels[at] + pixels[at + 1] + pixels[at + 2]) / 3;
          count++;
        }
      return sum / count;
    };
    try {
      const hidden = await open("KeePassXC", area.x + 30, area.y + 30);
      const shown = await open("OpenskyPlain", area.x + 330, area.y + 30);
      await wait(800);
      words = "hello";
      await scenario(
        "a password manager is black in the picture",
        {},
        async () => {
          await listen();
          await speak();
          await until(() => ended.length, "an end", 15000);
          const dark = shade(lastPicture, hidden),
            light = shade(lastPicture, shown);
          log(
            "password manager shade",
            Math.round(dark),
            "other",
            Math.round(light),
          );
          assert(dark < 40, `The password manager shows, shade ${dark}`);
          assert(light > 200, `The other window is hidden too, shade ${light}`);
        },
      );
    } catch (error) {
      console.log("FAIL a password manager is black in the picture");
      console.log("     " + error.message);
      failures.push("a password manager is black in the picture");
    } finally {
      for (const close of fixtures) {
        try {
          close();
        } catch {}
      }
      await wait(500);
    }
    await quiet();
  }
  // On Mac and Windows, the box that has the keyboard is only the cursor then.
  if (!second) {
    steps = undefined;
    tell("cursor");
    await wait(300);
    await scenario("an editor that names only its cursor", {}, async () => {
      await listen();
      await speak();
      await until(() => ended.length, "an end", 15000);
    });
  }
  tell("quit");
  await wait(200);
  assert.deepEqual(failures, []);
}

app
  .whenReady()
  .then(verify)
  .then(
    () => stop(0),
    (error) => {
      console.error(error.message);
      stop(1);
    },
  );
