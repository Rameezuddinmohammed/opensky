// Password managers stay out of every picture of the screen that goes to an
// AI. Each picture is taken with the windows of these apps painted black,
// except where another window covers them. Only an app's process or class
// name is read, never a window's title or contents.

// Names as Windows (program file), macOS (app) and X11 (window class) give
// them, compared without case, spaces, dashes or ".exe".
const exact = new Set([
  "bitwarden",
  "protonpass",
  "enpass",
  "roboform",
  "nordpass",
  "keeper",
  "keeperpasswordmanager",
  "lastpass",
  "dashlane",
  "keeweb",
  "strongbox",
  "macpass",
  "pwsafe",
  "passwordsafe",
  "stickypassword",
  "stpass",
  "buttercup",
  "padloc",
  "passbolt",
  "authy",
  "authydesktop",
  "keychainaccess",
  "passwords", // macOS 15's Passwords app
  "securityagent", // macOS asking for a password
  "credentialuibroker", // Windows asking for a password
  "seahorse", // GNOME Passwords and Keys
  "gcrprompter", // GNOME keyring asking for a password
  "kwalletmanager",
  "kwalletmanager5",
  "kwalletmanager6",
  "ksecretd",
]);
const prefixes = ["1password", "keepass", "pinentry", "bitwarden"];

const plain = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/\.exe$/, "")
    .replace(/[\s._-]+/g, "");

function secret(name) {
  const n = plain(name);
  return !!n && (exact.has(n) || prefixes.some((p) => n.startsWith(p)));
}

const overlap = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

// What is left of `rect` once `cut` is taken away: up to four rectangles.
function subtract(rect, cut) {
  if (!overlap(rect, cut)) return [rect];
  const parts = [];
  const top = Math.max(rect.y, cut.y),
    bottom = Math.min(rect.y + rect.height, cut.y + cut.height);
  if (cut.y > rect.y) parts.push({ ...rect, height: cut.y - rect.y });
  if (cut.y + cut.height < rect.y + rect.height)
    parts.push({
      ...rect,
      y: cut.y + cut.height,
      height: rect.y + rect.height - cut.y - cut.height,
    });
  if (cut.x > rect.x)
    parts.push({
      x: rect.x,
      y: top,
      width: cut.x - rect.x,
      height: bottom - top,
    });
  if (cut.x + cut.width < rect.x + rect.width)
    parts.push({
      x: cut.x + cut.width,
      y: top,
      width: rect.x + rect.width - cut.x - cut.width,
      height: bottom - top,
    });
  return parts.filter((p) => p.width > 0 && p.height > 0);
}

function clip(rect, area) {
  const x = Math.max(rect.x, area.x),
    y = Math.max(rect.y, area.y);
  const width = Math.min(rect.x + rect.width, area.x + area.width) - x,
    height = Math.min(rect.y + rect.height, area.y + area.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

// Many small pieces cost more to paint than they save. Past this, a password
// manager's whole visible frame is covered, which can only cover more.
const most = 48;

// `stack` lists the windows in view from front to back, each with a frame in
// the same units as `area`, the screen being shared. The answer is the parts
// of password managers in view, as fractions of that screen out of 1000.
function hiddenAreas(stack, area) {
  if (!Array.isArray(stack) || !area?.width || !area?.height) return [];
  const above = [];
  const hidden = [];
  for (const window of stack) {
    const frame = window?.frame && clip(window.frame, area);
    if (!frame) continue;
    if (secret(window.name)) {
      let left = [frame];
      for (const cover of above) {
        left = left.flatMap((part) => subtract(part, cover));
        if (left.length > most) {
          left = [frame];
          break;
        }
      }
      hidden.push(...left);
    }
    above.push(frame);
  }
  // Round outwards, so no sliver of the window shows at an edge.
  return hidden.map(({ x, y, width, height }) => {
    const left = Math.floor(((x - area.x) * 1000) / area.width),
      top = Math.floor(((y - area.y) * 1000) / area.height);
    return {
      x: left,
      y: top,
      w: Math.ceil(((x + width - area.x) * 1000) / area.width) - left,
      h: Math.ceil(((y + height - area.y) * 1000) / area.height) - top,
    };
  });
}

// Linux on X11. Stacking order, class names, process ids and frames only.
const x11Helper = String.raw`
import json
from Xlib import X, display
x = display.Display()
root = x.screen().root
atom = lambda name: x.intern_atom(name, only_if_exists=True)
stack = root.get_full_property(atom('_NET_CLIENT_LIST_STACKING'), X.AnyPropertyType)
out = []
for wid in reversed(stack.value if stack else []):
    try:
        win = x.create_resource_object('window', wid)
        if win.get_attributes().map_state != X.IsViewable:
            continue
        geometry = win.get_geometry()
        at = win.translate_coords(root, 0, 0)
        pid = win.get_full_property(atom('_NET_WM_PID'), X.AnyPropertyType)
        names = win.get_wm_class() or ()
        out.append({'name': names[-1] if names else '', 'other': names[0] if names else '',
                    'pid': pid.value[0] if pid else 0,
                    'frame': {'x': -at.x, 'y': -at.y, 'width': geometry.width, 'height': geometry.height}})
    except Exception:
        pass
print(json.dumps(out))
`;

function x11Stack() {
  const { execFile } = require("node:child_process");
  return new Promise((resolve) => {
    execFile(
      "python3",
      ["-I", "-c", x11Helper],
      { timeout: 1500, maxBuffer: 1 << 20 },
      (error, stdout) => {
        if (error) return resolve(null);
        try {
          // A class has two names. Either can be the app's.
          resolve(
            JSON.parse(stdout).map((w) => ({
              ...w,
              name: secret(w.other) ? w.other : w.name,
            })),
          );
        } catch {
          resolve(null);
        }
      },
    );
  });
}

module.exports = { secret, subtract, hiddenAreas, x11Stack };
