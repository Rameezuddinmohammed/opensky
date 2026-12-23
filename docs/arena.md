# Skydive-Arena: 13 live tasks to test Opensky

[Skydive-Arena](https://github.com/MiG-NJU/MiniSkydive/tree/main/skydive-arena) is a set of 13 real-time desktop tasks from the MiniSkydive project. Each runs in a browser and gives a score out of 1000. The world keeps moving while the agent thinks, so it tests speed as much as skill. `npm run arena` fetches the tasks, serves them on your computer, and records each score you save.

## Run it

You need Node.js, git and a browser. On Windows, in PowerShell, from this folder:

```powershell
npm run arena
```

The first time it downloads the tasks (about 35 MB) into `.arena\MiniSkydive`, at one fixed commit so everyone gets the same tasks. Then it opens the arena in your browser. For each task:

1. Turn sound on in the page (**Muted**, top right).
2. Click a task, then **Skydive prompt**, then **Copy & select Agent**.
3. Paste the prompt into Opensky's bar and press Enter. Don't touch the mouse or keyboard while it plays, because that stops Opensky.
4. At the results, click **Save log**.

The terminal picks up the saved log from your Downloads folder, records it in `.arena\scores.json`, and prints a table of your best comparable score for each task next to the published ones. Press Ctrl+C when you're done.

Other commands:

- `npm run arena -- scores` prints the table again.
- `npm run arena -- add path\to\log.json` records a log saved somewhere else.
- `npm run arena -- --downloads D:\Saves` watches another folder.
- `npm run arena -- --port 9000` uses another port.

## What makes a comparison fair

A score only means something next to another score taken the same way. Each saved run records the task, the settings in the game, the Opensky version and commit, and which AI and model Opensky used (only those settings, never a key). The table only uses runs that match the published setup:

- **Agent, not Human.** Copy & select Agent sets this.
- **Continuous** (the ladder of five levels), the default.
- **English** (`?lang=en`) and the default seed. The published table doesn't say which language it used, so English is the default here.
- **A finished run.** A run stopped partway isn't counted.

The model matters as much as the app. In the published table, MiniSkydive, Baseline CUA, Freefall and Open-Skydive all used **DeepSeek-V4.1-Flash**, so the comparison is between apps, not models. Skydive used OpenAI's own models. So:

- To compare Opensky with the open apps, run Opensky with DeepSeek-V4.1-Flash.
- To compare with Skydive, the ChatGPT sign-in is the closest, but it's still a different model, so say so next to the number.
- Run each task more than once and keep all the logs. The table shows the best, and the file keeps every run.

Run on the same kind of computer and screen size each time, close other heavy apps, and keep the browser window in front.

## What Opensky can't do in these tasks yet

Opensky hears only your microphone, only while voice is on, and it removes sound the computer itself plays. So it won't hear the game's spoken instructions or music. Only A1 (Where's the Ball?), A2 (Draw a Way Home) and B3 (Foley Studio) are sight only; expect low scores on the other ten until Opensky can listen to the computer's own sound. That is a measured gap, not a reason to skip them.

## Credit and licence

Skydive-Arena and the published scores are from [MiG-NJU/MiniSkydive](https://github.com/MiG-NJU/MiniSkydive) (Apache License 2.0; parts bundle Noto fonts, Univer, Three.js and MuJoCo under their own licences, listed in that folder). Opensky doesn't include or change their files: `npm run arena` downloads them to `.arena`, which git ignores, and serves them only to your own browser at `127.0.0.1`. Published scores are quoted from `skydive-arena/README.md` at commit `1d828838`.
