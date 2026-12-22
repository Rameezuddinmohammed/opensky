const { parse } = require("./hotkey");

// Windows key codes for the keys a shortcut can use.
const named = {
  Control: 0x11,
  Alt: 0x12,
  Shift: 0x10,
  Space: 0x20,
  Enter: 0x0d,
  Tab: 0x09,
  Left: 0x25,
  Up: 0x26,
  Right: 0x27,
  Down: 0x28,
};
function keyCodes(shortcut) {
  const parsed = parse(shortcut, "win32");
  if (!parsed) return [];
  return [...parsed.keys, parsed.key].map((key) => {
    if (named[key]) return named[key];
    const f = /^F(\d+)$/.exec(key);
    if (f) return 0x6f + Number(f[1]);
    return key.charCodeAt(0);
  });
}

// Hold to talk. If the shortcut's keys are still down when listening starts,
// everything said until they are all let go is the request, and letting go
// sends it at once. A quick press still listens hands free.
class HoldToTalk {
  constructor({
    down,
    every = 25,
    limit = 60000,
    setInterval: repeat = setInterval,
    clearInterval: clear = clearInterval,
    now = Date.now,
  } = {}) {
    Object.assign(this, { down, every, limit, repeat, clear, now });
    this.timer = null;
  }
  get active() {
    return this.timer !== null;
  }
  // `cancelled` runs when they let go before saying anything.
  start(shortcut, speech, cancelled = () => {}) {
    this.cancel();
    const keys = keyCodes(shortcut);
    if (!this.down || !speech?.hold || !keys.length) return false;
    if (!keys.some((key) => this.down(key))) return false;
    speech.hold(true);
    const until = this.now() + this.limit;
    let open = true;
    this.timer = this.repeat(() => {
      const held = keys.some((key) => this.down(key));
      // After a minute the request goes anyway. Keep watching until the keys
      // are up, so a repeating key can't close what was just sent.
      if (open && (!held || this.now() >= until)) {
        open = false;
        if (speech.letGo() === "cancelled") cancelled();
      }
      if (!held) this.cancel();
    }, this.every);
    return true;
  }
  // Stops watching the keys. Whatever was said stays with the speech.
  cancel() {
    if (this.timer !== null) this.clear(this.timer);
    this.timer = null;
  }
}

module.exports = { HoldToTalk, keyCodes };
