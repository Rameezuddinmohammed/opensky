const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SoundWake,
  SoundTeacher,
  cleanTemplate,
  soundCommand,
} = require("../app/sound-wake");
const { setOption } = require("../app/options");
const samples = require("./sound-samples");

function times(ear, x) {
  let n = 0;
  for (const block of samples.chunks(x)) if (ear.push(block)) n++;
  return n;
}
const heard = (sound, x, template) =>
  times(new SoundWake({ rate: samples.rate, sound, template }), x);
function teach(...parts) {
  const teacher = new SoundTeacher({ rate: samples.rate });
  const steps = [];
  for (const block of samples.chunks(samples.scene(...parts))) {
    const step = teacher.push(block);
    if (step) steps.push(step.heard);
  }
  return { teacher, steps };
}
const gap = () => samples.quiet(1);

test("a snap and a whistle are each heard once", () => {
  for (const [name, x] of samples.wanted.snap.slice(0, 3))
    assert.equal(heard("snap", x), 1, name);
  for (const [name, x] of samples.wanted.whistle)
    assert.equal(heard("whistle", x), 1, name);
});

test("typing, claps, doors, talk, music, beeps and singing don't wake it", () => {
  const ignored = [
    "typing",
    "a clap",
    "a knock",
    "a door slam",
    "talking",
    "music",
    "steady hiss",
    "an appliance beep",
    "a glass clink",
    "someone singing",
    "a snap while talking",
  ];
  for (const [name, x] of samples.unwanted.filter(([n]) =>
    ignored.includes(n),
  )) {
    assert.equal(heard("snap", x), 0, "snap: " + name);
    assert.equal(heard("whistle", x), 0, "whistle: " + name);
  }
  // Each preset ignores the other's sound.
  assert.equal(heard("snap", samples.wanted.whistle[0][1]), 0);
  assert.equal(heard("whistle", samples.wanted.snap[0][1]), 0);
});

test("two snaps a moment apart count once, and a new ear waits", () => {
  const x = samples.scene(samples.snap(), samples.quiet(0.5), samples.snap());
  assert.equal(heard("snap", x), 1);
  const late = new SoundWake({ rate: samples.rate, sound: "snap", wait: 1000 });
  // The snap lands half a second in, while this ear is still waiting.
  assert.equal(
    times(late, samples.join(samples.quiet(0.4), samples.snap(), gap())),
    0,
  );
});

test("someone can teach their own sound in three tries", () => {
  const { teacher, steps } = teach(
    samples.clap(),
    gap(),
    samples.clap(),
    gap(),
    samples.clap(),
  );
  assert.deepEqual(steps, [1, 2, 3]);
  const template = cleanTemplate(teacher.result());
  assert.equal(template.kind, "burst");
  // Every clap is a little different. Most new ones must still count.
  let claps = 0;
  for (let i = 0; i < 10; i++)
    claps += heard("mine", samples.scene(samples.clap()), template);
  assert.ok(claps >= 8, claps + " of 10 claps");
  assert.equal(heard("mine", samples.scene(samples.whistle()), template), 0);
  assert.equal(heard("mine", samples.scene(samples.typing(3)), template), 0);

  const low = samples.whistle(9000, 900);
  const tune = teach(low, gap(), low, gap(), low).teacher.result();
  assert.equal(tune.kind, "tone");
  assert.equal(heard("mine", samples.scene(low), tune), 1);
  // Someone else's whistle, an octave higher, isn't theirs.
  assert.equal(heard("mine", samples.scene(samples.whistle()), tune), 0);
});

test("tries that don't sound alike are refused", () => {
  const { teacher } = teach(
    samples.clap(),
    gap(),
    samples.whistle(),
    gap(),
    samples.clap(),
  );
  assert.throws(() => teacher.result(), /didn’t sound alike/);
  assert.throws(
    () => new SoundTeacher({ rate: samples.rate }).result(),
    /Not enough/,
  );
});

test("only a few numbers about a taught sound are kept", () => {
  assert.equal(cleanTemplate(null), null);
  assert.equal(cleanTemplate({ kind: "tone", frequency: "x" }), null);
  assert.equal(cleanTemplate({ kind: "burst", bands: [1] }), null);
  assert.deepEqual(
    cleanTemplate({
      kind: "tone",
      frequency: 900,
      frequencySpread: 0.01,
      audio: "data:audio/wav;base64,AA==",
    }),
    { kind: "tone", frequency: 900, frequencySpread: 0.01 },
  );
  assert.throws(() => new SoundWake({ rate: 16000, sound: "mine" }));
  assert.throws(() => new SoundWake({ rate: 16000, sound: "clap" }));
});

test("blocks arrive as Buffers, ArrayBuffers or odd slices", () => {
  const blocks = [...samples.chunks(samples.scene(samples.snap()))];
  const ear = () => new SoundWake({ rate: samples.rate, sound: "snap" });
  const count = (convert) => {
    const e = ear();
    return blocks.filter((b) => e.push(convert(b))).length;
  };
  assert.equal(
    count((b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length)),
    1,
  );
  assert.equal(
    count((b) => {
      const odd = Buffer.alloc(b.length + 1);
      b.copy(odd, 1);
      return odd.subarray(1);
    }),
    1,
  );
});

test("it can be set by voice or by typing, and turned off", () => {
  assert.equal(soundCommand("Wake up when I snap."), "snap");
  assert.equal(soundCommand("wake when I snap my fingers"), "snap");
  assert.equal(soundCommand("Answer me when I whistle"), "whistle");
  assert.equal(soundCommand("wake on a whistle"), "whistle");
  assert.equal(soundCommand("Stop waking to sounds"), "off");
  assert.equal(soundCommand("don't wake when I snap"), "off");
  assert.equal(soundCommand("open Spotify"), null);
  assert.equal(soundCommand("snap the window to the left"), null);
});

test("the setting is off unless chosen, and takes only known sounds", () => {
  assert.equal(setOption({}, "soundWake", "snap").soundWake, "snap");
  assert.equal(setOption({}, "soundWake", "").soundWake, "");
  assert.throws(() => setOption({}, "soundWake", "clap"));
  // A template can't be written from a window.
  assert.throws(() => setOption({}, "soundTemplate", { kind: "tone" }));
});

test("a snap made by a key or mouse button going down is ignored", () => {
  const { fromInput } = require("../app/sound-wake");
  assert.ok(fromInput(400, 420));
  assert.ok(fromInput(400, 300));
  assert.ok(!fromInput(400, 50), "pressed after the sound");
  assert.ok(!fromInput(400, 3000), "pressed long before");
  assert.ok(!fromInput(400, null), "the computer doesn't say");
  const [name, x] = samples.wanted.snap[0];
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const onset = x.findIndex((v) => Math.abs(v) > peak * 0.1);
  const onsetMs = (onset / samples.rate) * 1000;
  const run = (lag) => {
    let ear;
    ear = new SoundWake({
      rate: samples.rate,
      sound: "snap",
      // A key that went down `lag` ms before the sound began.
      pressedAgo: () =>
        lag === null ? null : ear.sounds.time * 20 - onsetMs + lag,
    });
    return times(ear, x);
  };
  assert.equal(run(null), 1, name);
  assert.equal(run(30), 0, "the key made the sound");
  assert.equal(run(2000), 1, "a key pressed two seconds earlier");
  assert.equal(run(-600), 1, "a key pressed after the snap");
});
