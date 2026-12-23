// How much thinking a request needs, judged on this computer from the words
// alone. Nothing here calls a model. Plain commands stay "low"; requests that
// ask to work something out, compare, plan or chain several steps get more.
// The caller decides what more means for its service and keeps the budget.

// Words that ask for reasoning, not a single click.
const reasoning = [
  /\b(?:figure|work|find|sort) (?:it |this |that )?out\b/,
  /\b(?:compare|comparison|analy[sz]e|analysis|evaluate|assess)\b/,
  /\b(?:plan|organi[sz]e|schedule|prioriti[sz]e|reconcile)\b/,
  /\b(?:calculate|compute|estimate|total|average|sum up)\b/,
  /\b(?:debug|troubleshoot|diagnose|why (?:is|does|did|won't|can't|isn't))\b/,
  /\b(?:summari[sz]e|explain|rewrite|draft|review|proofread)\b/,
  /\b(?:best|cheapest|fastest|most|least) (?:\w+ )?(?:one|option|way|deal|price)\b/,
  /\b(?:every|each|all (?:the|of))\b.*\b(?:and|then)\b/,
];
// Ways people chain steps in one breath.
const chains =
  /\b(?:and then|then|after that|afterwards|once (?:that's|it's) done|next|finally)\b|;/g;
// Single, plain steps that never need more thought.
const plain =
  /^(?:please )?(?:open|close|click|press|scroll|go (?:back|to)|show|hide|type|paste|copy|select|play|pause|stop|mute|unmute|minimi[sz]e|maximi[sz]e|switch to|zoom (?:in|out))\b/;

function difficulty(text) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}';\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "low";
  const said = words.join(" ");
  const steps = (said.match(chains) || []).length;
  const asks = reasoning.filter((r) => r.test(said)).length;
  if (plain.test(said) && !asks && steps < 2 && words.length < 14) return "low";
  let score = asks * 2 + steps;
  if (words.length >= 25) score += 2;
  else if (words.length >= 15) score += 1;
  if (score >= 4) return "high";
  if (score >= 2) return "medium";
  return "low";
}

// A cap on extra thinking, counted over the last hour, so usage stays bounded
// even if every request sounds hard.
class Budget {
  constructor({ perHour = 10, now = Date.now } = {}) {
    this.perHour = perHour;
    this.now = now;
    this.used = [];
  }
  left() {
    const hour = this.now() - 3600000;
    this.used = this.used.filter((t) => t > hour);
    return Math.max(0, this.perHour - this.used.length);
  }
  take() {
    if (!this.left()) return false;
    this.used.push(this.now());
    return true;
  }
}

// The level to ask for, given what the service can do. Falls back to the
// nearest lower level it lists; "low" when it lists none of them.
function pick(level, supported) {
  const order = ["low", "medium", "high"];
  if (!Array.isArray(supported) || !supported.length)
    return level === "high" ? "medium" : level;
  for (let i = order.indexOf(level); i >= 0; i--)
    if (supported.includes(order[i])) return order[i];
  return "low";
}

module.exports = { difficulty, Budget, pick };
