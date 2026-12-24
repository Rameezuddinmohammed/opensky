const test = require("node:test");
const assert = require("node:assert/strict");
const { secret, subtract, hiddenAreas } = require("../app/private-windows");
const { blackOut } = require("../app/screen-sample");

const screen = { x: 0, y: 0, width: 2000, height: 1000 };
const box = (x, y, width, height) => ({ x, y, width, height });

test("password managers are known by their program, app or class name", () => {
  for (const name of [
    "1Password.exe",
    "1Password 7",
    "Bitwarden.exe",
    "KeePassXC",
    "keepassxc",
    "KeePass.exe",
    "Proton Pass.exe",
    "proton-pass",
    "Keychain Access",
    "Passwords",
    "SecurityAgent",
    "CredentialUIBroker.exe",
    "pinentry-gtk-2",
    "Gcr-prompter",
    "seahorse",
  ])
    assert.ok(secret(name), name);
  for (const name of [
    "",
    "chrome.exe",
    "Code",
    "Finder",
    "explorer.exe",
    "PassMark",
  ])
    assert.ok(!secret(name), name);
});

test("a password manager in view is hidden, as a share of the screen", () => {
  const areas = hiddenAreas(
    [
      { name: "Code.exe", frame: box(1500, 0, 500, 300) },
      { name: "Bitwarden.exe", frame: box(200, 100, 400, 500) },
      { name: "explorer.exe", frame: box(0, 0, 2000, 1000) },
    ],
    screen,
  );
  assert.deepEqual(areas, [{ x: 100, y: 100, w: 200, h: 500 }]);
});

test("a window in front of it stays in view", () => {
  const areas = hiddenAreas(
    [
      { name: "chrome.exe", frame: box(400, 0, 1600, 1000) },
      { name: "KeePassXC.exe", frame: box(0, 0, 1000, 1000) },
    ],
    screen,
  );
  assert.deepEqual(areas, [{ x: 0, y: 0, w: 200, h: 1000 }]);
});

test("a password manager fully behind another window isn't painted", () => {
  const areas = hiddenAreas(
    [
      { name: "chrome.exe", frame: box(0, 0, 2000, 1000) },
      { name: "1Password.exe", frame: box(100, 100, 300, 300) },
    ],
    screen,
  );
  assert.deepEqual(areas, []);
});

test("only the part on the shared screen counts, rounded outwards", () => {
  const areas = hiddenAreas(
    [{ name: "Bitwarden", frame: box(-500, 333, 1001, 10) }],
    { x: 0, y: 0, width: 3000, height: 1000 },
  );
  // 0 to 501 of 3000 is 0 to 167 out of 1000 when rounded outwards.
  assert.deepEqual(areas, [{ x: 0, y: 333, w: 167, h: 10 }]);
  assert.deepEqual(
    hiddenAreas([{ name: "Bitwarden", frame: box(3000, 0, 100, 100) }], {
      x: 0,
      y: 0,
      width: 3000,
      height: 1000,
    }),
    [],
  );
});

test("a screen that doesn't start at zero", () => {
  const areas = hiddenAreas(
    [{ name: "Enpass", frame: box(-1500, 200, 500, 300) }],
    { x: -2000, y: 0, width: 2000, height: 1000 },
  );
  assert.deepEqual(areas, [{ x: 250, y: 200, w: 250, h: 300 }]);
});

test("cutting a window out of another leaves the rest", () => {
  const parts = subtract(box(0, 0, 100, 100), box(25, 25, 50, 50));
  const area = parts.reduce((n, p) => n + p.width * p.height, 0);
  assert.equal(area, 100 * 100 - 50 * 50);
  assert.deepEqual(subtract(box(0, 0, 10, 10), box(20, 20, 5, 5)), [
    box(0, 0, 10, 10),
  ]);
  assert.deepEqual(subtract(box(0, 0, 10, 10), box(-5, -5, 30, 30)), []);
});

test("too many pieces cover the whole visible frame instead", () => {
  const holes = [];
  for (let i = 0; i < 30; i++)
    holes.push({ name: "x", frame: box(10 + i * 30, 10 + i * 30, 5, 5) });
  const areas = hiddenAreas(
    [...holes, { name: "1Password", frame: box(0, 0, 1000, 1000) }],
    { x: 0, y: 0, width: 1000, height: 1000 },
  );
  assert.deepEqual(areas, [{ x: 0, y: 0, w: 1000, h: 1000 }]);
});

test("nothing to list hides nothing", () => {
  assert.deepEqual(hiddenAreas(null, screen), []);
  assert.deepEqual(hiddenAreas([], screen), []);
  assert.deepEqual(hiddenAreas([{ name: "1Password" }], screen), []);
});

function recorder() {
  const filled = [];
  return {
    filled,
    save() {},
    restore() {},
    fillRect: (...r) => filled.push(r),
  };
}

test("the hidden part is painted where the picture shows it", () => {
  const context = recorder();
  const full = { width: 2000, height: 1000 };
  // Whole picture drawn at half size.
  blackOut(
    context,
    [{ x: 100, y: 100, w: 200, h: 500 }],
    full,
    box(0, 0, 2000, 1000),
    0.5,
  );
  assert.deepEqual(context.filled, [[100, 50, 200, 250]]);
});

test("a close-up paints only its own part of the hidden window", () => {
  const context = recorder();
  const full = { width: 2000, height: 1000 };
  // A close-up of 1000 to 2000 across, full size. The window is at 800 to 1200.
  blackOut(
    context,
    [{ x: 400, y: 0, w: 200, h: 1000 }],
    full,
    box(1000, 0, 1000, 1000),
    1,
  );
  assert.deepEqual(context.filled, [[-200, 0, 400, 1000]]);
  const none = recorder();
  blackOut(none, [], full, box(0, 0, 10, 10), 1);
  blackOut(none, undefined, full, box(0, 0, 10, 10), 1);
  assert.deepEqual(none.filled, []);
});
