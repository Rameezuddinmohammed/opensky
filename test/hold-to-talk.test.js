const test = require("node:test");
const assert = require("node:assert/strict");
const { Speech } = require("../app/speech");
const { HoldToTalk, keyCodes } = require("../app/hold");
const { setOption } = require("../app/options");

// Made-up sound at 24 kHz, in 20 ms blocks of 480 samples.
const rate = 24000;
const size = rate / 50;
const seconds = (s) => new Float32Array(Math.round(s * rate));
function voice(s, level) {
  const x = seconds(s);
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    const syllable = Math.max(0, Math.sin(2 * Math.PI * 4 * t));
    let sum = 0;
    for (let h = 1; h <= 8; h++) sum += Math.sin(2 * Math.PI * 140 * h * t) / h;
    x[i] = level * syllable * sum;
  }
  return x;
}
function join(...parts) {
  const x = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) x.set(p, (at += p.length) - p.length);
  return x;
}
function block(x, n) {
  const data = Buffer.alloc(size * 2);
  for (let i = 0; i < size; i++) {
    const v = Math.round(x[n * size + i] ?? 0);
    data.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i * 2);
  }
  return data;
}
function setup() {
  const heard = { starts: 0, sent: [] };
  let speech;
  speech = new Speech(
    () => {
      heard.starts++;
      // Clients reset the speech when a request starts, as Codex does.
      speech.reset();
    },
    (audio) => heard.sent.push(audio.length),
    () => {},
    rate,
  );
  const play = (x) => {
    for (let n = 0; n < Math.floor(x.length / size); n++)
      speech.push(block(x, n));
  };
  return { speech, heard, play };
}

test("while held, a long pause doesn't end the request; letting go sends it", () => {
  const { speech, heard, play } = setup();
  speech.hold(true);
  play(join(voice(1, 3000), seconds(4), voice(1, 3000)));
  assert.equal(heard.starts, 1);
  assert.deepEqual(heard.sent, [], "nothing goes before they let go");
  assert.equal(speech.letGo(), "sent");
  assert.equal(heard.sent.length, 1);
  // All six seconds go, not just what came after the pause.
  assert.ok(heard.sent[0] > 6 * rate * 2 - 1000);
  assert.equal(speech.letGo(), null, "a second release does nothing");
});

test("letting go before saying anything cancels and sends nothing", () => {
  const { speech, heard, play } = setup();
  speech.hold(true);
  play(seconds(1.5));
  assert.equal(speech.letGo(), "cancelled");
  assert.deepEqual(heard.sent, []);
  // The next request listens hands free again.
  play(join(voice(2, 3000), seconds(3)));
  assert.equal(heard.sent.length, 1);
});

test("without a hold, speech still ends on its own after a pause", () => {
  const { speech, heard, play } = setup();
  play(join(seconds(1), voice(2, 3000), seconds(3)));
  assert.equal(heard.sent.length, 1);
  assert.equal(speech.letGo(), null);
});

test("a held request doesn't start a first step early", () => {
  const { speech, play } = setup();
  let probes = 0;
  speech.useLocalTranscription(
    async () => {
      probes++;
      return "open notepad and type hello";
    },
    null,
    () => false,
    { find: () => ({ key: "open" }), run: () => Promise.resolve() },
  );
  speech.hold(true);
  play(voice(3, 3000));
  assert.equal(probes, 0);
  assert.equal(speech.started, null);
});

test("dropping a hold leaves normal listening", () => {
  const { speech, heard, play } = setup();
  speech.hold(true);
  speech.hold(false);
  play(join(seconds(1), voice(2, 3000), seconds(3)));
  assert.equal(heard.sent.length, 1);
});

test("shortcuts become Windows key codes", () => {
  assert.deepEqual(keyCodes("Control+Space"), [0x11, 0x20]);
  assert.deepEqual(keyCodes("Control+Alt+K"), [0x11, 0x12, 0x4b]);
  assert.deepEqual(keyCodes("Shift+F9"), [0x10, 0x78]);
  assert.deepEqual(keyCodes("Alt+5"), [0x12, 0x35]);
  assert.deepEqual(keyCodes("nonsense"), []);
});

function watcher(start = new Set()) {
  const keys = new Set(start);
  let tick = null;
  let time = 0;
  const hold = new HoldToTalk({
    down: (key) => keys.has(key),
    setInterval: (fn) => (tick = fn),
    clearInterval: () => (tick = null),
    now: () => time,
  });
  const speech = {
    calls: [],
    hold(on) {
      this.calls.push(["hold", on]);
    },
    result: "sent",
    letGo() {
      this.calls.push(["letGo"]);
      return this.result;
    },
  };
  return {
    hold,
    speech,
    keys,
    step: (ms = 25) => {
      time += ms;
      tick?.();
    },
    ticking: () => tick !== null,
  };
}

test("a quick press listens hands free", () => {
  const { hold, speech } = watcher();
  assert.equal(hold.start("Control+Space", speech), false);
  assert.deepEqual(speech.calls, []);
  assert.equal(hold.active, false);
});

test("letting go of every key sends the request", () => {
  const { hold, speech, keys, step } = watcher([0x11, 0x20]);
  assert.equal(hold.start("Control+Space", speech), true);
  assert.equal(hold.active, true);
  keys.delete(0x20);
  step();
  assert.deepEqual(speech.calls, [["hold", true]], "Control is still down");
  keys.delete(0x11);
  step();
  assert.deepEqual(speech.calls, [["hold", true], ["letGo"]]);
  assert.equal(hold.active, false);
});

test("letting go with nothing said reports a cancel", () => {
  const { hold, speech, keys, step } = watcher([0x20]);
  speech.result = "cancelled";
  let cancelled = 0;
  hold.start("Control+Space", speech, () => cancelled++);
  keys.clear();
  step();
  assert.equal(cancelled, 1);
});

test("after a minute the request goes, and the key still can't toggle", () => {
  const { hold, speech, keys, step } = watcher([0x20]);
  hold.start("Control+Space", speech);
  step(60000);
  assert.deepEqual(speech.calls, [["hold", true], ["letGo"]]);
  assert.equal(hold.active, true, "a repeating key is still ignored");
  step(1000);
  assert.equal(speech.calls.length, 2, "sent once");
  keys.clear();
  step();
  assert.equal(hold.active, false);
});

test("stopping ends the watch without sending", () => {
  const { hold, speech, step, ticking } = watcher([0x20]);
  hold.start("Control+Space", speech);
  hold.cancel();
  step();
  assert.equal(ticking(), false);
  assert.deepEqual(speech.calls, [["hold", true]]);
});

test("a service without its own speech can't be held", () => {
  const { hold } = watcher([0x20]);
  assert.equal(hold.start("Control+Space", undefined), false);
  assert.equal(hold.start("Control+Space", {}), false);
});

test("hold to talk is off until they turn it on", () => {
  assert.equal(setOption({}, "holdToTalk", true).holdToTalk, true);
  assert.throws(() => setOption({}, "holdToTalk", "yes"));
});
