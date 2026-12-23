// Requests made while another runs, in the order they were made.
const most = 3;
class Queue {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  // Returns false when it is full. The same words twice in a row count once.
  add(text) {
    const words = String(text || "").trim();
    if (!words) return true;
    if (this.items.at(-1)?.toLowerCase() === words.toLowerCase()) return true;
    if (this.items.length >= most) return false;
    this.items.push(words);
    return true;
  }
  take() {
    return this.items.shift();
  }
  list() {
    return [...this.items];
  }
  clear() {
    this.items = [];
  }
}
// What words said while a request runs should do: stop it, replace it now
// (“instead …”, “forget that”, a correction), or wait their turn.
const replaces =
  /^(?:instead|forget (?:that|it)|cancel (?:that|it)|scrap that|never ?mind|stop that and)\b/i;
function decide(text, { isStop, isCorrection }) {
  if (isStop(text)) return "stop";
  if (replaces.test(String(text).trim()) || isCorrection(text)) return "now";
  return "wait";
}
module.exports = { Queue, most, decide };
