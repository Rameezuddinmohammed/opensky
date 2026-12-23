// Unfinished work, kept on this computer so Opensky can offer to carry on
// after it or the computer restarts. Off until they turn it on. Only the
// words of the request and its plan are kept, in Opensky's own folder, and
// never words that look like a password, a code or a card or ID number.
// Nothing runs by itself: after a restart the bar asks first.
const fs = require("node:fs");
const path = require("node:path");
const { secret } = require("./memory");

// After this long, carrying on would surprise them more than help.
const freshFor = 12 * 60 * 60 * 1000;

class Unfinished {
  constructor(folder, now = Date.now) {
    this.file = path.join(folder, "unfinished.json");
    this.now = now;
  }
  save(text, plan) {
    if (typeof text !== "string" || !text.trim() || text.length > 2000)
      return this.clear();
    if (secret(text)) return this.clear();
    const items = Array.isArray(plan)
      ? plan
          .filter(
            (item) => typeof item?.text === "string" && !secret(item.text),
          )
          .slice(0, 8)
          .map(({ text: line, done }) => ({ text: line, done: done === true }))
      : [];
    const temporary = this.file + "." + process.pid;
    try {
      fs.writeFileSync(
        temporary,
        JSON.stringify({ text, plan: items, at: this.now() }),
        { mode: 0o600 },
      );
      fs.renameSync(temporary, this.file);
    } catch {}
  }
  clear() {
    try {
      fs.rmSync(this.file, { force: true });
    } catch {}
  }
  // What was left, if it's recent. A file from too long ago is removed.
  read() {
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      return null;
    }
    const age = this.now() - saved?.at;
    if (
      typeof saved?.text !== "string" ||
      !saved.text.trim() ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > freshFor
    ) {
      this.clear();
      return null;
    }
    return {
      text: saved.text,
      plan: Array.isArray(saved.plan) ? saved.plan : [],
      at: saved.at,
    };
  }
}

// The request again, said so the AI checks what's already done.
function carryOnRequest({ text, plan }) {
  const done = (plan || []).filter((item) => item.done).map((i) => i.text);
  return (
    "Carry on with this request after a restart. Part of it may already be done, so look at the screen first" +
    (done.length ? ` (the plan had these done: ${done.join("; ")})` : "") +
    ": " +
    text
  );
}

module.exports = { Unfinished, carryOnRequest, freshFor };
