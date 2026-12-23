# Talk back and forth (preview)

With the ChatGPT sign-in, Opensky can hold a spoken conversation: a voice from ChatGPT talks with you, and when you ask for something on your screen, Opensky does it the usual way and the voice tells you how it went. It is off by default.

## Turn it on

1. Sign in with ChatGPT in Settings.
2. In Settings → Your AI, turn on **Talk back and forth (preview)**.
3. Open the bar and start talking.

It needs Codex CLI 0.154 or newer. The Codex that comes with Opensky is newer than that.

## What stays the same

- Opensky does every task. The voice only hands the request over, in your words, one task at a time. Each task goes through the same checks as a typed request, so anything that sends, pays, deletes or agrees still waits for your answer.
- While a question is on screen, the voice doesn't hear you. Your answer is heard on this computer, as before.
- **Stop** and Esc end the call and the task straight away.
- Mute mutes the call too.
- The sound that closes Opensky still works during a call.

## When it can't be used

If live voice isn't in your Codex version, your plan doesn't include it, your voice minutes have run out or the call drops, regular voice takes over at once and the bar says which of these happened. A task that is already running carries on and shows its result in the bar.

## Voice minutes

ChatGPT plans give a limited number of voice minutes over a rolling five hours. The plan's own count isn't shared with apps, so Settings shows the minutes used in the last five hours as counted on this computer, from what the voice service reports during each call. It can be lower than what ChatGPT counts if you also use voice elsewhere.

## What goes where

- Sound goes straight between your microphone and OpenAI over an encrypted WebRTC call. Opensky's main process only passes the call's opening offer and answer along.
- The bar reads only five kinds of event from the call: a hand-off, the minutes used, the words it heard (shown in the bar), an error, and the call ending. It sends back only a task's result and the pause while a question is open.
- Codex runs with no shell, no apps and no web search, and its own agent is told to reply "skip" without tools, so a hand-off doesn't run hidden work on your plan.
- No API key is used. As with other ChatGPT requests, keys in the environment are kept out of Codex.

## For other connections

The voice layer takes any provider that turns an offer into an answer, reports when a call ends, and can be stopped (`app/live-voice.js`). Only the ChatGPT sign-in has one for now.

## Not tested on a real account yet

This was built from Codex's documented live voice mode and tested with stand-ins for Codex and WebRTC. To check it on your computer:

1. Turn the setting on, open the bar and say "hi". You should hear a voice answer within a couple of seconds.
2. Say "open Notepad" (or "open TextEdit" on a Mac). The voice should say a short line, Notepad should open, and the voice should tell you it's done.
3. Say "close Notepad". The question should appear on screen; say "no". The voice should not have heard your "no", and Notepad should stay open.
4. Press Esc. The call should end at once.
5. Look at Settings → Your AI. It should show a few minutes used.

If step 1 shows "Regular voice is on" instead, the bar says why.

## Credit

The Codex side follows the public recipe in [Synero/hermes-live-voice](https://github.com/Synero/hermes-live-voice) (`docs/live-voice-recipe.md`, MIT licence). No code was copied from it.
