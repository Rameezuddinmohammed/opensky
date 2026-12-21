const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");

// Run the real preload with a fake speech server and a wait the test controls.
function preload(initial, { login = false, server = {} } = {}) {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const mocks = {
    electron: {
      app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
      ipcMain,
      globalShortcut: { unregister() {}, isRegistered: () => false },
      safeStorage: { isEncryptionAvailable: () => false },
    },
    "./native": {},
    "./setup-window": {},
    "./presence": {},
    "./controls/review": { reviewing: () => false },
    "./updates": { Updates: class {} },
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  const result = { starts: 0, waits: [] };
  const fake = {
    start() {
      result.starts++;
      return server.fail ? Promise.reject(Error("no")) : Promise.resolve("u");
    },
    ...server,
  };
  const wait = (ms) => {
    result.waits.push(ms);
    return Promise.resolve();
  };
  compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = initial__; whisper = fake__; startedAtLogin = atLogin__;
      preloadWhisper(wait__);`,
    ["require", "process", "initial__", "fake__", "atLogin__", "wait__"],
    { filename },
  )(
    (name) => mocks[name] ?? load(name),
    { platform: "win32", env: {}, argv: [] },
    initial,
    fake,
    login,
    wait,
  );
  return result;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("speech starts soon after Opensky opens when it will be used", async () => {
  const opened = preload({ provider: "chatgpt", localVoice: true });
  await settle();
  assert.deepEqual(opened.waits, [1500]);
  assert.equal(opened.starts, 1);

  const login = preload(
    { provider: "chatgpt", localVoice: true },
    { login: true },
  );
  await settle();
  assert.deepEqual(login.waits, [20000]);
  assert.equal(login.starts, 1);
});

test("speech doesn't preload when nothing would use it", async () => {
  for (const config of [
    { provider: "chatgpt", localVoice: true, voice: false },
    { provider: "chatgpt", localVoice: false },
    { provider: "chatgpt", localVoice: true, language: "zu" },
  ]) {
    const result = preload(config);
    await settle();
    assert.equal(result.starts, 0, JSON.stringify(config));
  }
  const damaged = preload(
    { provider: "chatgpt", localVoice: true },
    { server: { incomplete: true } },
  );
  await settle();
  assert.equal(damaged.starts, 0);
});

test("a failed preload stays quiet", async () => {
  const result = preload(
    { provider: "chatgpt", localVoice: true },
    { server: { fail: true } },
  );
  await settle();
  assert.equal(result.starts, 1);
});
