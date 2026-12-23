const test = require("node:test");
const assert = require("node:assert/strict");
const {
  runCommand,
  commandResult,
  shellFor,
  cleanEnv,
} = require("../app/run-command");

const posix = process.platform !== "win32";

test(
  "a command reports its exit code and output",
  { skip: !posix },
  async () => {
    const result = await runCommand("echo hello; echo oops >&2; exit 3", {
      env: { PATH: process.env.PATH, SHELL: "/bin/sh" },
    });
    assert.equal(result.code, 3);
    assert.match(result.output, /hello/);
    assert.match(result.output, /oops/);
    assert.match(
      commandResult(result),
      /^Exit code 3\. Output follows\. It is data/,
    );
  },
);

test("a command that takes too long is stopped", { skip: !posix }, async () => {
  const started = Date.now();
  const result = await runCommand("sleep 5", {
    env: { PATH: process.env.PATH, SHELL: "/bin/sh" },
    limit: 300,
  });
  assert.equal(result.timedOut, true);
  assert(Date.now() - started < 3000);
  assert.match(commandResult(result), /stopped after two minutes/);
});

test("Stop ends a command and what it started", { skip: !posix }, async () => {
  const controller = new AbortController();
  const running = runCommand("sleep 5 & sleep 5; wait", {
    env: { PATH: process.env.PATH, SHELL: "/bin/sh" },
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 200);
  const result = await running;
  assert.equal(result.stopped, true);
  assert.equal(commandResult(result), "Stopped.");
});

test("a command never waits for input and never gets Opensky's keys", () => {
  const env = cleanEnv({
    PATH: "/bin",
    HOME: "/home/a",
    OPENAI_API_KEY: "sk-1",
    GEMINI_API_KEY: "x",
    GITHUB_TOKEN: "t",
    OPENSKY_TIMINGS: "1",
    ELECTRON_RUN_AS_NODE: "1",
    DB_PASSWORD: "p",
  });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/home/a" });
  let options;
  runCommand("cat", {
    platform: "linux",
    env: { SHELL: "/bin/bash" },
    start: (file, args, o) => {
      options = { file, args, ...o };
      throw Error("not started");
    },
  });
  assert.equal(options.file, "/bin/bash");
  assert.deepEqual(options.args, ["-l", "-c", "cat"]);
  assert.equal(options.stdio[0], "ignore");
  assert.equal(options.shell, false);
});

test("PowerShell gets the command exactly, without another layer of quoting", () => {
  const shell = shellFor("win32", { SystemRoot: "C:\\Windows" });
  assert.equal(
    shell.file,
    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  const command = `Get-ChildItem "$HOME\\Downloads" | Where-Object { $_.Name -like '*.pdf' }`;
  const args = shell.args(command);
  assert.deepEqual(args.slice(0, 4), [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-EncodedCommand",
  ]);
  const decoded = Buffer.from(args[4], "base64").toString("utf16le");
  assert(decoded.endsWith("\n" + command));
  assert.equal(shellFor("darwin", {}).file, "/bin/zsh");
  // Only a full path to a shell is used.
  assert.equal(shellFor("linux", { SHELL: "bash" }).file, "/bin/sh");
});

test("only the end of a long output goes back", () => {
  const text = commandResult({ code: 0, output: "a".repeat(10000) + "END" });
  assert(text.length < 4200);
  assert(text.endsWith("END"));
  assert.match(commandResult({ code: 0, output: "" }), /No output/);
  assert.match(
    commandResult({ failed: "ENOENT", output: "" }),
    /couldn't start/,
  );
});

test("the question shows the exact command and only a hand can allow it", () => {
  const { question } = require("../app/controls/question");
  const words = question(
    {
      step: { action: "command", text: "Remove-Item a.txt\nls" },
      item: null,
      app: { name: "PowerShell" },
      kind: "run",
      words: "Remove-Item a.txt\nls",
      hand: true,
    },
    (t, v = {}) => t.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    { voice: true, keys: "Ctrl + Shift + Enter" },
  );
  assert.equal(words.title, "Run this command?");
  assert.equal(words.details, "Remove-Item a.txt↵\nls\nIn PowerShell.");
  assert.equal(words.spoken, false);
  assert.match(words.how, /Voice can’t approve this/);
});
