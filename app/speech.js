const { firstProbe, probeEvery, lastProbe, maxProbes } = require("./early");
const { canPreviewSpeech } = require("./local-services");
// The renderer sends 20 ms mono PCM16 blocks at the provider’s native rate.
function wave(data, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(data.length + 36, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return "data:audio/wav;base64," + Buffer.concat([h, data]).toString("base64");
}
// In a quiet room, anything above this level can be speech.
const minimumPower = 380 ** 2;
function power(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i += 2) sum += data.readInt16LE(i) ** 2;
  return sum / (data.length / 2);
}
function isLoud(data) {
  return power(data) > minimumPower;
}
// Steady sound around the microphone, like a fan, an air conditioner, rain or
// music, sets its own level. Speech has to stand clearly above it. The level
// is the quietest moment of the last second. Even fast speech has
// quiet moments between words, so a voice or a bang doesn't raise it, and it
// falls again as soon as the room gets quieter. Sound that never drops for
// a whole second becomes the new background. While a request is open, a
// voice that hardly dips, say in an echoing room, could look like that. So
// then the level only rises for sound that also stays even: a voice keeps
// swinging between syllables, while a fan or music hardly moves.
const backgroundRatio = 4;
const backgroundWindow = 25;
const backgroundWindows = 2;
const steadyRatio = 2;
const clearSpeech = 4096 ** 2;
class Background {
  constructor() {
    this.level = 0;
    this.windows = [];
    this.low = Infinity;
    this.high = 0;
    this.count = 0;
  }
  add(value, holding = false) {
    this.low = Math.min(this.low, value);
    this.high = Math.max(this.high, value);
    if (++this.count < backgroundWindow) return;
    this.windows.push({ low: this.low, high: this.high });
    if (this.windows.length > backgroundWindows) this.windows.shift();
    this.low = Infinity;
    this.high = 0;
    this.count = 0;
    // Fall at once, rise only after a full second (two half-second windows).
    const low = Math.min(...this.windows.map((w) => w.low));
    const steady = this.windows.every((w) => w.high <= w.low * steadyRatio);
    if (
      low < this.level ||
      (this.windows.length === backgroundWindows && (!holding || steady))
    )
      this.level = low;
  }
  // Four times the room, but never more than clear speech, or nobody could
  // make a spoken “stop” heard in a loud room. A room about as loud as clear
  // speech needs a little more than itself, or no request would end. From the
  // original Opensky's very loud room fix.
  loud(value) {
    const { level } = this;
    return (
      value >
      Math.max(
        minimumPower,
        Math.min(
          level * backgroundRatio,
          Math.max(clearSpeech, level * 1.7 ** 2),
        ),
      )
    );
  }
}
// A voice has a pitch: the sound repeats every 2.5 to 14 ms. Hiss, fans,
// typing, clicks and bangs don't. Look for that repeat at about 8 kHz, over
// this block and the one before it.
function pitch(data, before, rate) {
  const step = Math.max(1, Math.round(rate / 8000));
  const count = Math.floor(data.length / 2 / step);
  const x = new Float32Array(before.length + count);
  x.set(before);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += data.readInt16LE((i * step + j) * 2);
    x[before.length + i] = sum / step;
  }
  const near = Math.round(rate / step / 400);
  const far = Math.min(Math.round(rate / step / 70), x.length >> 1);
  let best = 0;
  let dip = 1;
  let low = 1;
  for (let lag = near; lag <= far; lag++) {
    let both = 0;
    let first = 0;
    let second = 0;
    for (let i = 0; i + lag < x.length; i++) {
      both += x[i] * x[i + lag];
      first += x[i] * x[i];
      second += x[i + lag] * x[i + lag];
    }
    const match = first && second ? both / Math.sqrt(first * second) : 0;
    low = Math.min(low, match);
    if (match > best) [best, dip] = [match, low];
  }
  // Rumble also matches itself at short delays, but the match only fades as
  // the delay grows. A voice falls away and comes back at its pitch.
  const voiced = best > 0.5 && (best - dip > 0.25 || best > 0.99);
  return { voiced, samples: x.subarray(x.length - count) };
}
function noTranscript(client, pending) {
  // Clear any provisional words so they don't look like an accepted command.
  client.partial?.("");
  const ignored = client.speech?.ignored;
  if (ignored && client.ignored) return client.ignored(ignored);
  if (client.missed) return client.missed(!!pending?.brief);
  const message = "Whisper didn’t recognize a command. Try again or type it.";
  client.done(client.tr?.(message) ?? message);
}
// How long somebody can think in the middle of a sentence, in 20 ms blocks.
// Give a speaker a full second to pick up the sentence, plus a little room
// for the beginning of the next word to register.
const thinkingBlocks = 60;
const onsetBlocks = 4;
// A finished sentence needs a shorter pause than one that trails off.
const finishedBlocks = 35;
// Speech starts with at least this many blocks with a pitch among the last
// few loud ones.
const voicedBlocks = 3;
// Updates on the words come every this many blocks.
const previewBlocks = 15;
// Less sound than this, without any words in it, wasn't somebody speaking.
const briefBlocks = 15;
// A computer that needs this many milliseconds for a clip has none to spare for
// guesses that the next word throws away.
const slow = 600;
// What belongs to the clip being spoken now, kept when a sound during the work
// turns out to be words and takes over.
const clipState = [
  ...["parts", "active", "loud", "quiet", "attempts", "partialBlocks", "sound"],
  ...["pending", "partialRequest", "waiting", "wordless", "late"],
  ...["skipPreviews", "voiced", "before", "probe", "probes", "probedAt"],
  ...["agreed", "started"],
];
const bits = (n) => (n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1) + ((n >> 3) & 1);
class Speech {
  // `working` says whether an earlier request is still under way.
  constructor(start, submit, prepare, rate = 24000, working = () => false) {
    this.working = working;
    this.rate = rate;
    // With direct audio there are no words yet to tell if this is a whole
    // command. Only a known local shortcut can take the shorter path.
    this.pauseBlocks = thinkingBlocks;
    this.prepare = prepare;
    this.start = start;
    this.submit = submit;
    // Keep what the room sounds like across requests.
    this.background = new Background();
    this.before = new Float32Array(0);
    this.late = [];
    this.reset();
  }
  // `complete` says whether these words are a whole built-in command. It must
  // not act on them. `early`, if given, can start the first built-in step of a
  // longer request while the person is still talking: `find(text)` returns a
  // plan or null, and `run(plan)` starts it, or returns nothing if it can't.
  useLocalTranscription(recognize, onPartial, complete = () => false, early) {
    this.pauseBlocks = 13;
    this.recognize = recognize;
    this.onPartial = onPartial;
    this.complete = complete;
    this.early = early;
  }
  discardProbe() {
    this.probe?.controller.abort();
    this.probe = null;
  }
  // Check what has been said so far for a first step that can run now.
  startProbe() {
    const controller = new AbortController();
    const request = { controller };
    this.probe = request;
    this.probes++;
    this.probedAt = this.parts.length;
    this.listen(wave(Buffer.concat(this.parts), this.rate), controller.signal)
      .then((text) => {
        if (this.probe === request) this.consider(text);
      })
      .catch(() => {})
      .finally(() => {
        if (this.probe === request) this.probe = null;
      });
  }
  // Two transcripts in a row must agree on the same first step, and the
  // person must still be talking. Only then does it start.
  consider(text) {
    if (!this.active || this.started || this.quiet >= this.pauseBlocks) return;
    const plan = text && text.trim() ? this.early.find(text.trim()) : null;
    if (!plan) {
      this.agreed = null;
      return;
    }
    if (this.agreed !== plan.key) {
      this.agreed = plan.key;
      return;
    }
    const promise = this.early.run(plan);
    if (!promise) return;
    // The request that follows waits for this and reports any failure.
    promise.catch(() => {});
    this.started = { ...plan, promise };
  }
  discardTranscript() {
    // Anything asked early from these words no longer stands.
    if (this.pending?.guessed) this.unguess?.();
    this.pending?.controller.abort();
    this.pending = null;
  }
  discardPartial() {
    if (!this.partialRequest) return;
    // Cancelling the response doesn't guarantee the server stopped working.
    // Give the rest of this utterance to the final transcript.
    this.skipPreviews = true;
    this.partialRequest.controller.abort();
    this.partialRequest = null;
  }
  // Turn what was said so far into text, and note how long that took.
  async read(signal, final = false) {
    // Whisper can make up words for a clip that is only the room.
    if (!this.sound) return "";
    const started = performance.now();
    const audio = wave(Buffer.concat(this.parts), this.rate);
    const text = await this.listen(audio, signal, final);
    this.took = performance.now() - started;
    return text?.trim();
  }
  // Whether there's time to transcribe words while they're still being said.
  get quick() {
    const every = previewBlocks * 20;
    return !(this.took >= every) && canPreviewSpeech(every);
  }
  startPartial() {
    if (!this.onPartial || this.parts.length < 12) return;
    // The work under way waits for this one, so it's worth the time anywhere.
    if (
      !this.undecided &&
      (this.skipPreviews || this.parts.length > 150 || !this.quick)
    )
      return;
    const controller = new AbortController();
    const request = { controller };
    this.partialRequest = request;
    this.read(controller.signal)
      .then((text) => {
        if (this.partialRequest !== request) return;
        this.heard(text);
        if (text) this.onPartial(text);
      })
      .catch(() => {})
      .finally(() => {
        if (this.partialRequest === request) this.partialRequest = null;
      });
  }
  async transcript(audio, signal, pending) {
    if (signal.aborted) {
      pending?.controller.abort(signal.reason);
      signal.throwIfAborted();
    }
    if (pending) {
      // A voice trial owns its own signal. Once end() hands off the clip,
      // reset() can no longer stop that local request.
      const caller = signal === pending.controller.signal ? null : signal;
      const cancel = () => pending.controller.abort(signal.reason);
      caller?.addEventListener("abort", cancel, { once: true });
      let text;
      try {
        text = await pending.result;
      } finally {
        caller?.removeEventListener("abort", cancel);
      }
      signal.throwIfAborted();
      const { error, last } = pending;
      // A timed-out clip already used the full Whisper budget. Other failures
      // get one more try.
      if (error && (last || error.cause?.name === "TimeoutError")) throw error;
      if (text || last) return text;
    }
    return this.listen(audio, signal, true);
  }
  // Words that aren't for Opensky become no words at all, so nothing early
  // starts, no caption shows and nothing is asked. The final words say why.
  async listen(audio, signal, final = false) {
    if (final) this.ignored = null;
    // Off unless they turn it on: a voice that isn't theirs becomes no words,
    // before anything is turned into text.
    if (this.speaker && !this.speaker(audio)) {
      if (final) this.ignored = "voice";
      return "";
    }
    // With the check on, Whisper also says how sure it is.
    const sure = this.addressee ? {} : undefined;
    const text = await this.recognize(audio, signal, sure);
    if (!this.addressee) return text;
    const heard = this.addressee(text || "", sure);
    if (final) this.ignored = heard.ignored || null;
    return heard.text;
  }
  // Turn what was said so far into text, on this computer only.
  hear(last) {
    // The pause has started. Leave the local server to the real transcript.
    this.discardProbe();
    const controller = new AbortController();
    const pending = { controller, last };
    this.pending = pending;
    pending.result = this.read(controller.signal, true)
      .then(
        (text) => (pending.text = text),
        (error) => (pending.error = error),
      )
      .then(() => {
        pending.settled = true;
        if (this.pending === pending) {
          this.heard(pending.text);
          this.decide();
          // Still the same pause: the AI can start on these words while
          // the pause confirms them. It acts only if they're the final ones.
          if (
            this.pending === pending &&
            this.guess &&
            this.active &&
            !this.held &&
            !this.waiting &&
            !this.started &&
            !pending.stale &&
            pending.text?.trim()
          ) {
            pending.guessed = true;
            this.guess(pending.text.trim());
          }
        }
        const clip = this.late.find((late) => late.pending === pending);
        if (clip) this.arrive(clip);
        return pending.text;
      });
  }
  // A sound during a request could be a door or a new instruction. The work
  // goes on until there are words, but no new step starts before that.
  get unclear() {
    return this.undecided || this.late.some(({ wordless }) => !wordless);
  }
  get undecided() {
    return this.waiting && !this.wordless;
  }
  heard(text) {
    if (!this.waiting) return;
    this.wordless = !text;
    if (!text) return;
    this.waiting = false;
    this.interject();
  }
  // The new instruction takes over. start() forgets every clip, and the person
  // may still be speaking.
  interject() {
    const clip = {};
    for (const name of clipState) clip[name] = this[name];
    this.pending = this.partialRequest = this.probe = null;
    this.late = [];
    this.start();
    for (const name of clipState) this[name] = clip[name];
  }
  // A clip that ended before it was turned into text. If that failed, nobody
  // knows what was said. It could have been “stop”.
  arrive(clip) {
    this.late = this.late.filter((late) => late !== clip);
    if (!clip.pending.text && !clip.pending.error) return;
    this.interject();
    this.submit(clip.audio, clip.pending, null);
  }
  // The shortest pause is over. A whole command ends the request. Anything
  // else gives the speaker time to go on.
  decide() {
    if (this.quiet < this.pauseBlocks || this.loud) return;
    const { pending } = this;
    if (!pending) return this.hear(true);
    if (!pending.settled || pending.stale) return;
    const { text, error, last } = pending;
    if (text) {
      if (
        this.complete(text) ||
        (this.quiet >= finishedBlocks && this.early?.finished?.(text))
      )
        this.end();
    } else if (last || error?.cause?.name === "TimeoutError") this.end();
    else this.hear(true);
  }
  // Hold to talk: while the shortcut is held, every sound is part of the
  // request and no pause ends it. `hold(false)` drops the hold without
  // sending anything.
  hold(on = true) {
    this.held = on === true;
    if (this.held) this.heardHeld = 0;
  }
  // Letting go sends what was said at once. Returns "sent", or "cancelled"
  // when nothing was said, or null when no hold is open.
  letGo() {
    if (!this.held) return null;
    const said = this.active && this.heardHeld >= onsetBlocks;
    this.held = false;
    if (said) {
      this.end();
      return "sent";
    }
    this.reset();
    return "cancelled";
  }
  end() {
    this.held = false;
    if (this.pending?.stale) this.discardTranscript();
    const { waiting, wordless } = this;
    if (waiting && !this.pending) this.hear(true);
    // The submitted turn now owns cancellation of the local request.
    const { pending, started } = this;
    this.pending = null;
    const audio = wave(Buffer.concat(this.parts), this.rate);
    if (pending) pending.brief = this.sound < briefBlocks;
    this.clear();
    if (waiting) {
      const clip = { audio, pending, wordless };
      this.late.push(clip);
      if (pending.settled) this.arrive(clip);
      return;
    }
    // Local transcription may still be running and may never need a picture.
    // Leave Stop in reach until the request actually asks for the screen.
    if (!this.recognize) this.prepare?.();
    this.submit(audio, pending, started);
  }
  reset() {
    this.clear();
    for (const { pending } of this.late) pending.controller.abort();
    this.late = [];
  }
  clear() {
    this.discardTranscript();
    this.discardPartial();
    this.discardProbe();
    this.started = null;
    this.agreed = null;
    this.probes = 0;
    this.probedAt = 0;
    this.partialBlocks = 0;
    this.attempts = 0;
    this.parts = [];
    this.loud = 0;
    // Which of the last few blocks had a pitch, newest in the lowest bit.
    this.voiced = 0;
    this.quiet = 0;
    this.active = false;
    this.held = this.waiting = this.wordless = false;
    this.sound = 0;
    this.skipPreviews = false;
  }
  // While the shortcut is held, the request starts with the first sound and
  // only letting go ends it. No first step starts early, because the keys that
  // are held down would join anything it types.
  pushHeld(loud) {
    if (loud) this.heardHeld++;
    if (loud) this.sound++;
    if (!this.active) {
      const prefix = this.parts;
      this.start();
      // Starting a request resets the speech, but not the hold.
      this.held = true;
      this.parts = prefix;
      this.active = true;
      this.partialBlocks = 0;
    }
    this.loud = loud ? this.loud + 1 : 0;
    this.quiet = loud ? 0 : this.quiet + 1;
    if (loud && !this.partialRequest && ++this.partialBlocks >= 15) {
      this.partialBlocks = 0;
      this.startPartial();
    }
    if (this.parts.length >= 1500) this.end();
  }
  // The room got louder while a clip was open: the clip began with the room
  // itself. Keep only what stands out from it, and a moment before that.
  settle() {
    this.room = this.background.level;
    const clear = this.parts.map((part) => this.background.loud(power(part)));
    const first = clear.findIndex((loud, i) => loud && clear[i + 1]);
    this.parts = this.parts.slice(first < 0 ? -14 : Math.max(0, first - 14));
    this.sound = clear.filter(Boolean).length;
  }
  push(bytes) {
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    const level = power(data);
    // Once a request is open, the room's level rises more slowly.
    this.background.add(level, this.active);
    const loud = this.background.loud(level);
    this.parts.push(data);
    if (this.held) return this.pushHeld(loud);
    if (!this.active) {
      if (this.parts.length > 14) this.parts.shift();
      // Only check for a pitch while it might be the start of speech.
      const sound = loud ? pitch(data, this.before, this.rate) : null;
      this.before = sound?.samples ?? new Float32Array(0);
      this.loud = loud ? this.loud + 1 : 0;
      this.voiced =
        ((this.voiced << 1) | (sound?.voiced ? 1 : 0)) &
        ((1 << onsetBlocks) - 1);
      if (this.loud >= onsetBlocks && bits(this.voiced) >= voicedBlocks) {
        const prefix = this.parts;
        // During work, a sound only takes over once Whisper finds words in it.
        // The work can end while its last interruption is still being read.
        this.waiting =
          !!this.recognize && (this.working() || this.late.length > 0);
        if (!this.waiting) this.start();
        this.parts = prefix;
        this.active = true;
        this.partialBlocks = 0;
        this.sound = onsetBlocks;
        this.room = this.background.level;
      }
    } else {
      this.loud = loud ? this.loud + 1 : 0;
      if (loud) this.sound++;
      // A hum that was there before the room was known can open a clip. Once
      // the room is known, count again what stood out from it. With nothing
      // left, Whisper never hears the clip and nobody is told about a miss.
      if (this.background.level > this.room) this.settle();
      // Until something stands out from the room, keep only a moment of it.
      else if (!this.sound && this.parts.length > 14) this.parts.shift();
      const limit = this.recognize ? thinkingBlocks : this.pauseBlocks;
      // Ignore brief noises in the middle of a pause. Near the end there
      // isn't time to distinguish a noise from the start of the next word,
      // so give the speaker the full pause again.
      const talking =
        loud &&
        (this.quiet < this.pauseBlocks ||
          this.loud >= onsetBlocks ||
          this.quiet >= limit - onsetBlocks);
      if (talking) this.discardTranscript();
      else if (loud && this.pending) this.pending.stale = true;
      if (!loud && !this.undecided) this.discardPartial();
      if (talking && !this.partialRequest) {
        this.partialBlocks++;
        // Find out sooner whether to stop the work under way.
        const enough = this.undecided && this.quick ? 8 : previewBlocks;
        if (this.partialBlocks >= enough) {
          this.partialBlocks = 0;
          this.startPartial();
        }
      }
      this.quiet = talking ? 0 : this.quiet + 1;
      // Look for a first built-in step while the person keeps talking. Limit
      // the extra work on the local server.
      if (
        this.early &&
        talking &&
        !this.started &&
        !this.probe &&
        this.probes < maxProbes &&
        this.parts.length >= firstProbe &&
        this.parts.length <= lastProbe &&
        this.parts.length - this.probedAt >= probeEvery &&
        this.early.ready?.() !== false
      )
        this.startProbe();
      // Only Whisper can start early. Apart from an agreed first step above,
      // keep every action, screenshot and remote request behind the end of
      // speech. Limit repeat work on the local server during longer
      // dictation.
      if (
        this.recognize &&
        this.quiet === this.pauseBlocks - 7 &&
        this.parts.length <= (this.guess ? 500 : 150) &&
        this.attempts < (this.took > slow ? 1 : 2)
      ) {
        this.attempts++;
        this.hear(false);
      }
      if ((!loud && this.quiet >= limit) || this.parts.length >= 1500)
        this.end();
      else if (this.recognize) this.decide();
    }
  }
}
// Off unless they turn it on: while a request runs, words turned into text
// here are heard out first, and the app decides whether they wait their
// turn, replace the request or stop it. Audio the AI hears itself can't be.
function holds(client) {
  return !!client.speech?.recognize && client.keepWorking?.() === true;
}
async function heardAside(client, audio, pending) {
  const controller = pending?.controller ?? new AbortController();
  try {
    const text = await client.speech.transcript(
      audio,
      controller.signal,
      pending,
    );
    if (!client.closed && !controller.signal.aborted && text)
      client.queue?.(text);
  } catch {
    // Words that couldn't be heard change nothing that's running.
  }
}
module.exports = {
  holds,
  heardAside,
  Speech,
  Background,
  wave,
  isLoud,
  pitch,
  power,
  noTranscript,
};
