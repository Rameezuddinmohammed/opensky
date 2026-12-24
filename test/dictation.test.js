const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Dictation, parse, steps, wantsDictation } = require("../app/dictation");
const { validate } = require("../app/commands");

test("dictation starts only on a short ask, never on a request that mentions it", () => {
  for (const ask of [
    "Start dictation",
    "start dictation please",
    "OK, type what I say.",
    "Dictate",
  ])
    assert.ok(wantsDictation(ask), ask);
  for (const other of [
    "dictate an email to Sam about the invoice",
    "how do I start dictation in Word",
    "type hello",
    "",
  ])
    assert.equal(wantsDictation(other), false, other);
});

test("speech becomes clean text: filler out, spoken marks in, sentences capitalised", () => {
  assert.deepEqual(parse("Hello, um, this is a test."), [
    { text: "Hello, this is a test." },
  ]);
  assert.deepEqual(parse("is it ready question mark", { after: "Done." }), [
    { text: " Is it ready?" },
  ]);
  assert.deepEqual(parse("and then the rest comma", { after: "First" }), [
    { text: " and then the rest," },
  ]);
  // "Period" in the middle of a sentence is a word, not a mark.
  assert.deepEqual(parse("the trial period ends soon"), [
    { text: "The trial period ends soon" },
  ]);
  assert.deepEqual(parse("Dear Sam, new paragraph thanks for the notes."), [
    { text: "Dear Sam," },
    { breaks: 2 },
    { text: "Thanks for the notes." },
  ]);
});

test("stop and scratch that are commands, not text", () => {
  for (const stop of ["Stop dictation.", "That's all", "I'm done!"])
    assert.deepEqual(parse(stop), [{ stop: true }]);
  assert.deepEqual(parse("Scratch that."), [{ undo: true }]);
  // Said inside a sentence, they're words.
  assert.equal(parse("please stop dictation software ads")[0].stop, undefined);
});

test("every step dictation types is one the desktop accepts", () => {
  const all = [
    ...steps({ text: "Hello there." }),
    ...steps({ breaks: 2 }),
    ...steps({ undo: true, length: 19 }),
  ];
  assert.equal(all.length, 5);
  for (const batch of all) {
    assert.ok(batch.length <= 8);
    assert.doesNotThrow(() => validate(batch.map((s) => ({ ...s }))));
  }
  assert.equal(all.slice(2).flat().length, 19, "one Backspace a character");
  assert.deepEqual(steps({ undo: true, length: 0 }), []);
});

test("a dictation types in order, takes back the last part and stops when told", async () => {
  const typed = [];
  const said = [];
  const session = new Dictation({
    type: async (batch) => {
      await new Promise((r) => setTimeout(r, 1));
      typed.push(batch);
    },
    say: (state) => said.push(state),
  });
  const first = session.heard("hello world.");
  const second = session.heard("this goes in second.");
  await Promise.all([first, second]);
  assert.deepEqual(
    typed.map((b) => b[0].text),
    ["Hello world.", " This goes in second."],
  );
  assert.equal(session.count(), 6);
  await session.heard("scratch that");
  assert.equal(session.count(), 2);
  assert.equal(typed.at(-1).length, " This goes in second.".length - 8 * 2);
  assert.ok(said.some((s) => s.undone));
  assert.deepEqual(await session.heard("stop dictation"), { stopped: true });
  assert.equal(session.active, false);
  assert.equal(session.why, "asked");
  assert.deepEqual(await session.heard("more words"), { ignored: true });
});

test("a typing failure doesn't stop the next sentence from being tried", async () => {
  let fail = true;
  const typed = [];
  const session = new Dictation({
    type: async (batch) => {
      if (fail) {
        fail = false;
        throw Error("no window");
      }
      typed.push(batch[0].text);
    },
  });
  await assert.rejects(session.heard("one"));
  await session.heard("two");
  assert.deepEqual(typed, ["Two"]);
});
