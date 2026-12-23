# Desktop benchmarks

Run these checks from a reviewed checkout after the [development setup](../CONTRIBUTING.md). They need no provider, API key, microphone, screen sharing or accessibility permission. Each run creates temporary workflows and deletes them when it finishes.

```sh
npm run bench:desktop
npm run bench:desktop:window
```

On headless Linux use `xvfb-run -a npm run bench:desktop:window`. The first command runs in memory. The second runs the same tasks in a hidden, sandboxed Electron window with its own temporary profile. Chromium lays out the controls and handles the clicks inside that document. Neither runner sends operating system input.

## What has to pass

Each case checks the exact controls that came up for review, the sequence of clicks the test app received, its final page and checkbox state, and the reason replay finished or paused. A reported success by itself cannot pass a case. The [test suite](../test/desktop-benchmarks.test.js) runs the in-memory checks and deliberately misdirects a click in a separate test to check the scoring.

| Scenario                                                                                                       | Expected result                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Advance from Page 1, then try from Page 2 with all tab names still visible                                     | Only the first run clicks **Next**. Both end on Page 2.                                                                               |
| Check **Preview**, repeat with missing state, then try a box that ignores input                                | The box changes once on success. Missing state prevents a click. An ignored click stops the next action even when the screen changes. |
| Find the last control after 128 others, add a second **Next** at the end, or cut a scan short                  | The unique last control works. An ambiguous or incomplete list prevents input.                                                        |
| Change the selected page, add a duplicate label, lose access to the tab’s state or switch apps during approval | The original proposal cannot send input.                                                                                              |
| Decline review, stop, or take control                                                                          | No input follows the interruption.                                                                                                    |
| A button receives the action but fails to acknowledge it                                                       | One click reaches the app and replay pauses.                                                                                          |
| A delayed action uses a superseded capture with identical pixels                                               | The action stops before review or input.                                                                                              |
| Replay a learned two-click task after the controls have moved                                                  | The saved template has two placeholders. Only **Preview** and **Next** come up for approval and receive input, in that order.         |
| Leave out the second name when running the learned task                                                        | Input validation stops the task before the first approval or click.                                                                   |
| A second **Next** appears as soon as **Preview** is selected                                                   | Only **Preview** is approved and clicked. The new ambiguity stops replay on Page 1.                                                   |

The [runner](../scripts/desktop-bench.js) uses the production [workflow parser and replay](../app/workflows.js), [control map](../app/controls/map.js) and [Guard](../app/controls/guard.js). The [test app](../scripts/desktop-bench-fixture.js) supplies synthetic controls, screen changes and outcomes. The runner simulates native accessibility responses, input delivery, approvals and interruptions, with Guard delays disabled. Run the [smoke tests](../scripts/smoke-workflows.js) as well to exercise the app’s command handler. Platform-specific accessibility behavior and provider performance need separate verification.

## Daily report

The window test also runs a [report editor](../scripts/report-task.js) with two sample entries. A seven-step workflow checks **Include totals**, previews the report and saves a draft. The test checks all three simulated reviews, the actual sequence of clicks received by the document and one saved draft showing “2 entries · Total 42”. Repeating the request must leave one draft. Declining the last review, pressing Stop or replacing the target with an identical-looking button must leave the preview intact and save nothing.

A separate run sends a free-form request through the local vision client. A simulated model reads the control hints in four successive requests. Each click needs a fresh picture of the editor, and the test checks the final draft independently of the model’s answer. Chromium handles input and screenshots inside the isolated window. Native accessibility and approval responses are simulated.

To start the workflow by voice, pass a reviewed Whisper build folder. For example, on an Apple Silicon Mac after packaging, run

```sh
npm run bench:desktop:window -- dist/mac-arm64/Opensky.app/Contents/Resources/whisper
```

The [voice runner](../scripts/spoken-workflow.js) plays synthetic speech in 20 ms blocks through the local voice client. It must recognize “Run workflow daily report” and dispatch the saved workflow once without contacting an AI. The [speech server check](../scripts/check-whisper.js) also tests whether “Stop listening” is recognized as a stop command after a restart. Both fixtures use eSpeak NG 1.52.0, English at 165 words per minute, resampled to 16 kHz mono PCM16. No microphone or speech synthesizer is needed to run them.

CI tests the packaged Mac and Windows speech servers. On Linux, `npm run whisper -- --test-linux` builds the pinned server and downloads its checksum-verified model to `vendor/whisper/linux-<architecture>` for testing only. On an x64 Linux runner, run `xvfb-run -a npm run bench:desktop:window -- vendor/whisper/linux-x64`. Without a folder the workflow starts with a text command on all three platforms.

## Two documents and a calculation

The [inventory task](../scripts/inventory-task.js) opens a second tab in the hidden window. The tab changes immediately, but the document appears 400 ms later on the test clock. A simulated model reads the last line by matching pixels from each image against samples rendered in that window. It selects the calculator, enters `38*12-17` and checks that the result is 439. Reading the first tab again would give 17.

The test checks each review, the sequence of actions and the displayed result. Stopping during the repaint must prevent the calculator click. Declining the typing step must leave the input empty. Replacing the target during review must prevent the first click.

## Reading a result

The commands print one JSON line per case and a summary. The window test then reports the daily report and inventory cases separately. Any mismatch fails the run. A wrong action is an unexpected click or a click on a different control at that point in the sequence. A missing click also fails its case. A false pause is an interruption in a case expected to complete. The gate requires every case to pass, zero wrong actions and zero false pauses.

The timing fields are in milliseconds. They cover replay after setup, including control lookups, simulated approval, and result verification. The summary gives the median and 95th percentile across scenarios. Compare repeated runs on the same machine and with the same runner. Timing is diagnostic and has no pass threshold.

## Hearing where a request ends

```sh
npm run bench:voice
```

The [voice runner](../scripts/voice-bench.js) plays the two recorded commands and made-up voices through the shipped speech code in 20 ms blocks: in a quiet room, over a fan, over music, with a 0.7 s pause in the middle and as 8 s of fast speech that hardly dips. Each case runs twice, once with the voice heard on this computer (a simulated speech server answers 160 ms after it is asked) and once with the voice heard by the AI. A case passes when one request opens, holds every word and ends once. The runner also plays noise alone: steady hiss, loud hiss, typing, a bang and music. Noise passes when it opens no request. Music that is already playing when the microphone opens may open one request that closes within 3 s, and the runner reports that separately.

The summary gives the median time from the last word to the end of the request. It is measured on the simulated clock, so it is the same on every machine. Add `--app ../other-checkout/app` to run the same cases against another version.

With the voice heard on this computer, each case also counts what Ask ChatGPT before you finish talking would do: how many times it would start early, how many of those were dropped because talking went on or the words changed, and, for a try that is used, how much sooner ChatGPT starts than it would at the end of the request. Whole commands end at once and never start early. Those figures are on the simulated clock too; how much sooner ChatGPT answers on a real PC also depends on how fast the speech server and ChatGPT are.

The summary's `forMe` part runs Only act on speech meant for me over the 36 made-up transcripts in [the fixture](../test/fixtures/addressed.json), 16 of them meant for someone else. It counts false starts (speech for someone else that would run) and missed requests (requests that would be dropped), with the check off, on, and on with a wake word. The rules were written against these same transcripts, so a clean score here only shows they agree with them. Real speech, other accents and Whisper's own mistakes still need to be tried.

The `soundWake` part plays made-up finger snaps, whistles, claps and noise (typing, one key, a knock, a door slam, talking, music, hiss, an appliance beep, a glass clink, singing) through [Wake and close with a sound](../app/sound-wake.js). For the snap, the whistle and a clap taught in three tries it counts missed sounds and false wakes, next to the simple way of waking on any sudden 20 dB jump. It also gives the time to check one 20 ms block on this machine. The sounds are [synthesised](../test/sound-samples.js), not recorded, so they show the rules work as intended, not how often a real snap is heard in a real room.

## Recovering from a model's mistake

```sh
npm run bench:loop
```

The [loop runner](../scripts/loop-bench.js) plays a scripted AI through the Chat Completions client that DeepSeek, OpenRouter, Vercel, TrustedRouter, Anthropic and custom endpoints share. The task takes three scrolls and a final answer, so four requests at best. In each case the model makes one common mistake in the middle of the task: too many steps, no steps, a place off the picture, broken JSON, two calls at once, steps written as text or an unknown tool. A case passes when the task finishes, nothing from the broken reply runs and the mistake costs one extra request. Another case repeats the same mistake and must pause without acting. The last repeats it with a stronger model to ask, which must finish the task with one request to that model.
