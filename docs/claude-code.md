# Using Opensky from Claude Code

Your own Claude Code can use your computer through Opensky. Claude Code does the thinking with your own Claude plan; Opensky takes the pictures, shows you what happens, asks before anything that sends, pays, deletes or agrees, and stops when you press Stop or Esc.

Opensky never reads, stores or passes your Claude sign-in, and it never starts Claude Code. You start Claude Code and sign in to it yourself. Opensky only answers Claude Code's requests over a local pipe (Windows) or a socket file in Opensky's settings folder (macOS and Linux), never over a network port.

## Turn it on

1. In Opensky, open Settings → AI and turn on **Let Claude Code use this computer**.
2. Settings shows the command that adds Opensky to Claude Code for this install. Copy it and run it once in a terminal.

For a copy of this repository on Windows, started with `npm start`, it looks like this in PowerShell, from the repository folder:

```powershell
claude mcp add opensky --scope user -- node "$PWD\app\mcp\server.js"
```

For the installed app, Settings shows a command that runs `Opensky.exe` with `ELECTRON_RUN_AS_NODE=1`, so no separate Node.js is needed.

3. Start Claude Code and ask it to do something on your screen. It uses two tools: `look` takes a fresh picture, and `act` does steps from the latest picture and returns the new one.

## What Opensky still decides

- Every step goes through the same checks as any other AI's steps. A step that sends, pays, deletes, runs, moves or agrees to something waits for your answer.
- While Claude Code works, Opensky takes no other request, and other Claude Code windows wait.
- Pressing Stop or Esc, taking over the mouse or keyboard, or starting your own request ends Claude Code's turn. That Claude Code connection gets no more until you reconnect Opensky with `/mcp` in Claude Code.
- Turning the setting off closes the pipe straight away.
