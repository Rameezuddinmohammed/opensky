const test = require("node:test");
const assert = require("node:assert/strict");
const { isCorrection, Corrections, window } = require("../app/repair");

test("corrections are told apart from new requests that start the same way", () => {
  for (const text of [
    "no, I meant Slack",
    "not that one, the blue one",
    "actually make it three",
    "wait, not Chrome, Firefox",
    "use Gmail instead",
    "the other one",
    "change it to Friday",
  ])
    assert.equal(isCorrection(text), true, text);
  for (const text of [
    "no thanks",
    "no",
    "no worries",
    "actually what time is it",
    "open Slack",
    "make a new folder called taxes",
    "not now",
    "I mean it's late",
  ])
    assert.equal(isCorrection(text), false, text);
});

test("a correction carries the request it changes, and only for a minute", () => {
  let now = 0;
  const fixes = new Corrections(() => now);
  assert.equal(fixes.note("no, I meant Slack"), undefined);
  fixes.remember("open Spotify");
  now = 5000;
  const note = fixes.note("no, I meant Slack");
  assert.match(note, /“open Spotify”/);
  assert.match(note, /no, I meant Slack/);
  assert.match(note, /treat them as a new one/);
  assert.equal(fixes.note("open Slack"), undefined);
  fixes.remember("no, I meant Slack", true);
  assert.match(
    fixes.note("no, the other one"),
    /open Spotify \(corrected: no, I meant Slack\)/,
  );
  now += window + 1;
  assert.equal(fixes.note("no, the other one"), undefined);
});
