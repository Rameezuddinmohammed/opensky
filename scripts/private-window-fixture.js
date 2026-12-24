// A plain white window for the check that password managers are hidden. The
// check starts it under a password manager's program name, and another name.
const path = require("node:path");
const os = require("node:os");
const { app, BrowserWindow } = require("electron");

const [x, y, width, height] = process.argv.slice(-4).map(Number);
app.setPath(
  "userData",
  path.join(os.tmpdir(), "opensky-private-fixture-" + process.pid),
);
app.whenReady().then(() => {
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    show: false,
    focusable: false,
    skipTaskbar: true,
    backgroundColor: "#ffffff",
  });
  win.loadURL("data:text/html,<body style='background:#fff'></body>");
  win.once("ready-to-show", () => {
    win.showInactive();
    setTimeout(
      () => console.log("READY " + JSON.stringify(win.getBounds())),
      400,
    );
  });
});
process.stdin.on("end", () => app.quit());
process.stdin.resume();
