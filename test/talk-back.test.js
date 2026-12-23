const test = require("node:test");
const assert = require("node:assert/strict");
const {
  speakable,
  Sentences,
  overlap,
  echo,
  talkOver,
} = require("../app/talk-back");

test("markup, code and web addresses are not read out", () => {
  assert.equal(
    speakable(
      "## Steps\n- Open **Settings** at https://example.com/a\n```js\nx()\n```\nSee [the docs](https://x.y).",
    ),
    "Steps Open Settings at See the docs.",
  );
});

test("sentences are spoken as they complete, the rest at the end", () => {
  const s = new Sentences();
  assert.deepEqual(s.take("It's 3"), []);
  assert.deepEqual(s.take("It's 3.5 degrees. Bring"), ["It's 3.5 degrees."]);
  assert.deepEqual(s.take("It's 3.5 degrees. Bring a coat! Also"), [
    "Bring a coat!",
  ]);
  assert.deepEqual(
    s.take("It's 3.5 degrees. Bring a coat! Also gloves", true),
    ["Also gloves"],
  );
  const zh = new Sentences();
  assert.deepEqual(zh.take("今天很冷。带外套"), ["今天很冷。"]);
});

test("long answers stop being read and stay on screen", () => {
  const s = new Sentences(30);
  assert.deepEqual(
    s.take("One two three. Four five six. Seven eight nine.", true),
    ["One two three.", "Four five six."],
  );
  assert.deepEqual(
    s.take("One two three. Four five six. Seven eight nine. Ten.", true),
    [],
  );
});

test("its own voice heard back is an echo", () => {
  const said = "The meeting moved to Thursday at three. Bring the slides.";
  assert.ok(echo("the meeting moved to thursday", said));
  assert.ok(echo("meeting moved Thursday at three", said));
  assert.ok(!echo("open my calendar", said));
  assert.equal(overlap("", said), 0);
});

test("talking over: stop at once, new requests yield, listening sounds don't", () => {
  const said = "The meeting moved to Thursday at three.";
  assert.equal(talkOver("Stop", said), "stop");
  assert.equal(talkOver("uh-huh", said), "keep");
  assert.equal(talkOver("Okay.", said), "keep");
  assert.equal(talkOver("moved to Thursday at three", said), "keep");
  assert.equal(talkOver("open my calendar", said), "yield");
  assert.equal(talkOver("wait", said), "keep");
  assert.equal(talkOver("打开日历", said), "yield");
  assert.equal(talkOver("", said), "keep");
});
