const { languageCode } = require("./languages");
const { pointerMode } = require("./input-guard");

// Settings apply one at a time, as soon as someone changes them. Each has its
// own check, so a window can't store anything else.
const flag = (value) => typeof value === "boolean";
const options = {
  voice: flag,
  autoListen: flag,
  localVoice: flag,
  holdToTalk: flag,
  askStronger: flag,
  askEarly: flag,
  thinkHarder: flag,
  comeBack: flag,
  remembers: flag,
  talkBack: flag,
  liveBar: flag,
  corrections: flag,
  queue: flag,
  liveVoice: flag,
  computerSound: flag,
  forMe: flag,
  runCommands: flag,
  resumeWork: flag,
  onlyMyVoice: flag,
  hidePasswordManagers: flag,
  voiceStrictness: (value) => ["relaxed", "balanced", "strict"].includes(value),
  cursorSpeed: (value) => ["slow", "balanced", "fast"].includes(value),
  wakeWord: (value) =>
    typeof value === "string" &&
    value.length <= 24 &&
    /^[\p{L}\p{M} '-]*$/u.test(value),
  soundWake: (value) => ["", "snap", "whistle", "mine"].includes(value),
  claudeCode: flag,
  slow: flag,
  shareControls: flag,
  oneWindow: flag,
  automaticUpdates: flag,
  reviewMode: (value) => ["matters", "all", "never"].includes(value),
  speed: (value) => ["", "priority", "ultrafast"].includes(value),
  pointerMode: (value) => value === pointerMode(value),
  language: (value) =>
    typeof value === "string" && languageCode(value) === value,
  preferences: (value) => typeof value === "string" && value.length <= 3000,
  show: (value) => ["bar", "dock", "both"].includes(value),
  setupStep: (value) =>
    typeof value === "string" && /^[a-z]{1,20}$/.test(value),
};
function setOption(config, name, value) {
  if (!Object.hasOwn(options, name) || !options[name](value))
    throw Error("That setting couldn’t be changed.");
  const next = { ...config, [name]: value };
  // This is their own choice now, so an update leaves it alone.
  if (name === "reviewMode") next.asksLess = true;
  return next;
}
module.exports = { setOption };
