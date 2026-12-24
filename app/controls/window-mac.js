// Public window-server metadata only. No window titles, icons or thumbnails.
// A focused accessibility window without a unique match is unusable.
const { windowNumber } = require("../window-only");
let read;
function createReader() {
  const ffi = require("koffi");
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const list = lib.func("void *CGWindowListCopyWindowInfo(uint32_t, uint32_t)");
  const count = lib.func("long CFArrayGetCount(void *)");
  const at = lib.func("void *CFArrayGetValueAtIndex(void *, long)");
  const get = lib.func("void *CFDictionaryGetValue(void *, void *)");
  const number = lib.func("bool CFNumberGetValue(void *, int, void *)");
  const rect = lib.func(
    "bool CGRectMakeWithDictionaryRepresentation(void *, void *)",
  );
  const text = lib.func(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const release = lib.func("void CFRelease(void *)");
  const cString = lib.func(
    "bool CFStringGetCString(void *, _Out_ uint8_t *, long, uint32_t)",
  );
  const key = (name) => text(null, "kCGWindow" + name, 0x08000100);
  const owner = key("OwnerPID"),
    layer = key("Layer"),
    bounds = key("Bounds"),
    id = key("Number"),
    ownerName = key("OwnerName"),
    alpha = key("Alpha");
  const buffer = Buffer.alloc(32);
  const nameBuffer = Buffer.alloc(512);
  function name(info) {
    const value = get(info, ownerName);
    if (!value || !cString(value, nameBuffer, 512, 0x08000100)) return "";
    return nameBuffer.toString("utf8", 0, nameBuffer.indexOf(0));
  }
  function seen(info) {
    const value = get(info, alpha);
    return !value || !number(value, 13, buffer) || buffer.readDoubleLE(0) > 0;
  }
  function integer(info, k) {
    const value = get(info, k);
    return value && number(value, 3, buffer) ? buffer.readInt32LE(0) : null;
  }
  // From front to back, for the apps that `wanted` accepts. With `every`, at
  // any level, with the app's name, for keeping password managers out.
  return (wanted, every = false) => {
    const windows = list(1 | 16, 0); // Onscreen only, excluding desktop elements
    if (!windows) return null;
    try {
      const candidates = [];
      const length = count(windows);
      for (let i = 0; i < length; i++) {
        const info = at(windows, i);
        const pid = integer(info, owner);
        const level = integer(info, layer);
        if (!wanted(pid) || (every ? level < 0 || !seen(info) : level !== 0))
          continue;
        const box = get(info, bounds);
        if (!box || !rect(box, buffer)) {
          if (every) continue;
          return null;
        }
        const [x, y, width, height] = [0, 8, 16, 24].map((offset) =>
          buffer.readDoubleLE(offset),
        );
        candidates.push({
          pid,
          layer: every ? level : 0,
          frame: { x, y, width, height },
          id: integer(info, id),
          ...(every && { name: name(info) }),
        });
      }
      return candidates;
    } finally {
      release(windows);
    }
  };
}
const find = (wanted, every) => (read ??= createReader())(wanted, every);
const windows = (pid) => find((owner) => owner === pid);
module.exports = (pid, frame) => {
  const found = windows(pid);
  return found && windowNumber(found, pid, frame);
};
// The windows of an app that are in view, front to back.
module.exports.windows = windows;
// The app with the window on top, other than this one.
module.exports.topApp = (own) => {
  try {
    return find((owner) => owner !== own)?.[0]?.pid ?? null;
  } catch {
    return null;
  }
};
// Every window in view but this app's, front to back, with its app's name.
module.exports.stack = (own) => find((owner) => owner !== own, true) ?? [];
