// Off by default: this computer's own sound, added to what a live AI hears.
// Blocks arrive from the bar beside the microphone's, 20 ms each at the same
// rate; each microphone block takes the oldest waiting one. Only a few wait,
// so the sound is never more than a moment behind the voice.
const most = 5;
const level = 0.7;
class SoundMix {
  constructor() {
    this.waiting = [];
  }
  push(bytes) {
    if (!(bytes instanceof ArrayBuffer) && !ArrayBuffer.isView(bytes)) return;
    this.waiting.push(bytes);
    if (this.waiting.length > most) this.waiting.shift();
  }
  // The microphone block with the computer's sound in it, or as it came.
  mix(bytes) {
    const sound = this.waiting.shift();
    if (!sound) return bytes;
    const mic = samples(bytes);
    const other = samples(sound);
    if (mic.length !== other.length) return bytes;
    const out = new Int16Array(mic.length);
    for (let i = 0; i < mic.length; i++)
      out[i] = Math.max(-32768, Math.min(32767, mic[i] + other[i] * level));
    return out.buffer;
  }
  clear() {
    this.waiting = [];
  }
}
function samples(bytes) {
  const view = ArrayBuffer.isView(bytes)
    ? bytes
    : new Uint8Array(bytes instanceof ArrayBuffer ? bytes : 0);
  return new Int16Array(
    view.buffer.slice(
      view.byteOffset,
      view.byteOffset + (view.byteLength & ~1),
    ),
  );
}
module.exports = { SoundMix };
