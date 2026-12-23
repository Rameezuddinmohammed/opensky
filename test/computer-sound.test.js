const { test } = require("node:test");
const assert = require("node:assert/strict");
const { computerSound, mixSound } = require("../app/computer-sound");
const { SoundMix } = require("../app/sound-mix");
const { createShare } = require("../app/share");

function track(kind, settings = {}) {
  return {
    kind,
    readyState: "live",
    stopped: false,
    stop() {
      this.stopped = true;
      this.readyState = "ended";
    },
    getSettings: () => settings,
  };
}
function media(audio, video = track("video")) {
  const asked = [];
  return {
    asked,
    video,
    async getDisplayMedia(options) {
      asked.push(options);
      const tracks = [video, audio].filter(Boolean);
      return {
        getVideoTracks: () => [video],
        getAudioTracks: () => (audio ? [audio] : []),
        getTracks: () => tracks,
      };
    },
  };
}

test("this computer's sound is used only when Opensky's own voice is left out", async () => {
  const sound = track("audio", { restrictOwnAudio: true });
  const kept = media(sound);
  assert.equal(await computerSound(kept), sound);
  // The picture is dropped at once: nothing of the screen is kept.
  assert.equal(kept.video.stopped, true);
  assert.equal(sound.stopped, false);
  const [options] = kept.asked;
  assert.equal(options.audio.restrictOwnAudio, true);
  assert.equal(options.audio.echoCancellation, false);
  assert.equal(options.systemAudio, "include");

  // Without that promise the AI could hear itself, so nothing is used.
  for (const settings of [{}, { restrictOwnAudio: false }]) {
    const unsafe = track("audio", settings);
    const asked = media(unsafe);
    assert.equal(await computerSound(asked), null);
    assert.equal(unsafe.stopped, true);
    assert.equal(asked.video.stopped, true);
  }
  // No sound at all, an ended track or a refusal: nothing, and no error.
  assert.equal(await computerSound(media(null)), null);
  const ended = track("audio", { restrictOwnAudio: true });
  ended.readyState = "ended";
  assert.equal(await computerSound(media(ended)), null);
  assert.equal(
    await computerSound({
      getDisplayMedia: async () => {
        throw Error("NotAllowedError");
      },
    }),
    null,
  );
});

test("the microphone and this computer go out on one track", () => {
  const made = [];
  const node = (name) => {
    const n = {
      name,
      to: [],
      gain: { value: 1 },
      connect(other) {
        n.to.push(other.name);
        return other;
      },
    };
    made.push(n);
    return n;
  };
  const out = node("out");
  out.stream = { getAudioTracks: () => ["mixed"] };
  global.MediaStream = class {
    constructor(tracks) {
      this.tracks = tracks;
    }
  };
  const context = {
    createMediaStreamDestination: () => out,
    createMediaStreamSource: (s) => node(`source ${s.tracks[0]}`),
    createGain: () => node("gain"),
  };
  assert.equal(mixSound(context, "mic", "pc"), "mixed");
  const mic = made.find((n) => n.name === "source mic");
  const pc = made.find((n) => n.name === "source pc");
  const gain = made.find((n) => n.name === "gain");
  assert.deepEqual(mic.to, ["out"]);
  assert.deepEqual(pc.to, ["gain"]);
  assert.deepEqual(gain.to, ["out"]);
  assert.ok(gain.gain.value < 1);
  delete global.MediaStream;
});

test("this computer's sound is mixed into the voice, never ahead of it", () => {
  const block = (...values) => new Int16Array(values).buffer;
  const mix = new SoundMix();
  // Nothing waiting: the microphone block goes as it came.
  const alone = block(100, -100);
  assert.equal(mix.mix(alone), alone);

  mix.push(block(1000, -1000));
  assert.deepEqual([...new Int16Array(mix.mix(block(100, 100)))], [800, -600]);
  // Loud sound can't wrap around.
  mix.push(block(32767, -32768));
  assert.deepEqual(
    [...new Int16Array(mix.mix(block(32767, -32768)))],
    [32767, -32768],
  );
  // Only a moment waits, so a stalled microphone can't build a backlog.
  for (let i = 0; i < 50; i++) mix.push(block(i, i));
  assert.equal(mix.waiting.length, 5);
  assert.deepEqual([...new Int16Array(mix.mix(block(0, 0)))], [31, 31]);
  // Blocks of another size are left alone, and clear drops what waits.
  mix.push(block(1, 2, 3));
  mix.clear();
  assert.equal(mix.waiting.length, 0);
  const odd = block(5);
  mix.push(block(1, 2));
  assert.equal(mix.mix(odd), odd);
  // Anything that isn't audio is ignored.
  mix.push("not audio");
  mix.push(null);
  assert.equal(mix.waiting.length, 0);
});

test("sound comes with the screen only when the voice session asked for it", async () => {
  const answers = [];
  const share = () => createShare(async () => "screen");
  await share().answer((v) => answers.push(v));
  await share().answer((v) => answers.push(v), { audio: true });
  await share().answer((v) => answers.push(v), { audio: false });
  assert.deepEqual(answers, [
    { video: "screen" },
    { video: "screen", audio: "loopback" },
    { video: "screen" },
  ]);
});

test("this computer's sound is wired only to the AI, behind the setting", () => {
  const fs = require("node:fs");
  const read = (file) =>
    fs.readFileSync(
      require("node:path").join(__dirname, "..", "app", file),
      "utf8",
    );
  const main = read("main.js");
  const bar = read("bar.js");
  // Off unless chosen, never on Linux, and only for an AI that hears itself.
  assert.match(
    main,
    /if \(config\.computerSound !== true \|\| \(!windows && !mac\) \|\| waylandOnly\)\s*return false;/,
  );
  // The screen handler adds sound only when this voice session asked.
  assert.match(
    main,
    /audio: req\.audioRequested === true && voice && !!computerSoundWanted\(\)/,
  );
  // Only the bar can send it, and only while voice is on.
  assert.match(
    main,
    /ipcMain\.on\("computer-audio", \(event, bytes\) => \{\s*if \(event\.sender !== bar\?\.webContents \|\| !voice\) return;/,
  );
  // Never into the sound that closes Opensky or into a question's answer.
  const audio = main.slice(main.indexOf('ipcMain.on("audio"'));
  const handler = audio.slice(0, audio.indexOf("});"));
  assert.match(handler, /voiceEar\?\.push\(bytes\)/);
  assert.match(handler, /answer\?\.audio\(bytes\)/);
  // Stop drops what waits.
  assert.match(
    main,
    /function stop\([\s\S]{0,400}computerSoundMix\.clear\(\);/,
  );
  // The bar sends it on its own channel, never on the microphone's.
  assert.match(bar, /sky\.send\(\s*"computer-audio"/);
  assert.doesNotMatch(bar, /sky\.send\("audio", [^)]*computerTrack/);
});

test("an AI that hears this computer is told its sound makes no requests", () => {
  const main = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "..", "app", "main.js"),
    "utf8",
  );
  assert.match(main, /computerSoundWanted\(\) === "stream" && heardComputer/);
  assert.match(main, /computer: \(\) => computerSoundWanted\(\) === "call"/);
});
