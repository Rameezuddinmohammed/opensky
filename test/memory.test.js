const test = require("node:test");
const assert = require("node:assert/strict");
const { memoryCommand, secret, addNote, forgetNote } = require("../app/memory");

test("remember and rules are picked up in their own words", () => {
  assert.deepEqual(memoryCommand("Remember that I use metric units"), {
    kind: "remember",
    note: "I use metric units.",
  });
  assert.deepEqual(memoryCommand("from now on, keep emails short"), {
    kind: "remember",
    note: "Keep emails short.",
  });
  assert.deepEqual(memoryCommand("Never open links in a new window!"), {
    kind: "remember",
    note: "Never open links in a new window.",
  });
  assert.deepEqual(memoryCommand("okay, always reply in English"), {
    kind: "remember",
    note: "Always reply in English.",
  });
});

test("ordinary requests and reminders are not memory", () => {
  for (const said of [
    "Remember to call Mom at 5",
    "never mind",
    "open my email",
    "always on top",
    "remember this",
    "",
    "what's on my screen",
  ])
    assert.equal(memoryCommand(said), undefined, said);
});

test("forget and list", () => {
  assert.deepEqual(memoryCommand("Forget that I use metric units."), {
    kind: "forget",
    note: "I use metric units",
  });
  assert.equal(memoryCommand("forget it"), undefined);
  assert.deepEqual(memoryCommand("What do you remember about me?"), {
    kind: "list",
  });
  assert.deepEqual(memoryCommand("what are my rules"), { kind: "list" });
});

test("secrets are refused before anything is saved", () => {
  for (const note of [
    "My bank password is hunter22",
    "My card number is 4111 1111 1111 1111",
    "My Aadhaar is on file",
    "Use the API key sk-abcdefghijklmnop123",
    "The OTP comes by text",
  ])
    assert.ok(secret(note), note);
  assert.ok(!secret("I use metric units."));
  assert.throws(
    () => addNote("", "My pin is 1234"),
    /passwords, codes, or card or ID numbers/,
  );
});

test("adding keeps what is there, skips repeats and stops when full", () => {
  const first = addNote("Be brief.", "I use metric units.");
  assert.equal(first, "Be brief.\n- I use metric units.");
  assert.equal(addNote(first, "i use metric units"), first);
  assert.throws(() => addNote("", "x ".repeat(200)), /too long/);
  assert.throws(
    () => addNote("y".repeat(2990), "I use metric units."),
    /instructions are full/,
  );
});

test("forgetting removes only the lines with every word named", () => {
  const notes =
    "- I use metric units.\n- Keep emails short.\n- Units of work are hours.";
  const out = forgetNote(notes, "that I use metric units");
  assert.deepEqual(out.removed, ["- I use metric units."]);
  assert.equal(
    out.preferences,
    "- Keep emails short.\n- Units of work are hours.",
  );
  assert.deepEqual(forgetNote(notes, "the").removed, []);
  assert.deepEqual(forgetNote(notes, "pizza toppings").removed, []);
});
