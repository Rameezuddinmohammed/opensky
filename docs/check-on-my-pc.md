# Check the real app on your own PC

`npm run check:pc` runs the same real-app checks that GitHub’s Windows and Linux machines run, on your PC instead. It takes 3 to 5 minutes and ends with PASS or FAIL.

## What it does on your screen

- Opens Opensky with a separate test profile in your temporary folder. Your own settings, keys and history aren’t read or changed, and the test profile is deleted at the end.
- Opens two small test windows of its own, then a pretend person moves your mouse, clicks Opensky’s bar and those windows, and types short words into them. Keep your hands off the mouse and keyboard until it says it’s done. If you touch them, a check fails, but nothing is typed anywhere else.
- The AI and the speech server are stand-ins inside the check, and a tone plays into Opensky instead of your microphone. Nothing you say is heard and no AI is asked. It also draws a circle and an arrow on your screen for a few seconds.
- With a second screen, it also opens a window and the bar there.
- If the speech files are there (see [voice from source](voice-from-source.md)), it then runs the real speech server on a public recording, which it downloads from GitHub.

It leaves a `check-results` folder in the repository: `summary.txt`, a screenshot for each check and `timings.jsonl`. Git ignores that folder.

## Run it on Windows

Quit any installed Opensky from the tray first, so the two don’t compete for the same shortcut. Then, in PowerShell, from your copy of the repository:

```powershell
git fetch origin
git switch claude/five-more
npm ci
npm run check:pc
```

Then paste the contents of `check-results\summary.txt`, which this prints at the end too.

## What only you can check

The check can’t use your microphone or judge what you see. Try these by hand afterwards with `npm start`:

- **Your voice:** **Settings → Voice → Teach my voice**, read the five sentences, turn on **Only answer my voice**, then have someone else or a video speak.
- **Dictation:** click in Notepad, say “start dictation”, a sentence, “scratch that”, another sentence, then “stop dictation”.
- **Drawings:** ask it to circle something and keep it, then say “clear the drawing”.
- **Screens:** with two screens, ask for something “on my right screen”.
- **Pointer:** **Settings → More → Opensky’s pointer speed**, then watch it move at Slow and Fast.
