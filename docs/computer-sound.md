# Hear this computer’s sound

Off by default. Settings → Voice → **Hear this computer’s sound**. It shows on Windows and macOS when the AI hears directly: a live connection such as Gemini Live, or two-way voice with ChatGPT.

While voice is on, the AI hears what the computer plays (a video, a call, a game) beside your voice. When voice is off, nothing is heard.

## How it works

- The bar asks Chromium for the screen with its sound (`getDisplayMedia` with `systemAudio: "include"`), and Opensky’s main process answers with `audio: "loopback"` only for the voice session that asked, only with the setting on.
- The picture that comes with it is stopped at once. Screenshots for a request still go through the usual path.
- Opensky’s own voice must be left out, or the AI would hear itself. The bar asks for `restrictOwnAudio: true` and checks the track’s settings. If Chromium doesn’t confirm it, the sound is dropped and voice works as before.
- With a live connection, the sound goes to the main process on its own channel and is mixed into each 20 ms microphone block just before it reaches the AI (`app/sound-mix.js`). At most five blocks wait, so it never lags the voice by more than 100 ms. With two-way voice, the sound is mixed into the call’s track in the bar.
- The sound never reaches the local sound check, the snap or whistle that closes Opensky, or the answer to one of Opensky’s questions. A video can’t start a request or answer one.
- The AI is told that it also hears the computer, and that only the person at the microphone makes requests. That lowers the risk of a video or a call asking for something, but a model can still get it wrong, so every step still goes through Opensky's usual checks: paying, sending, deleting and running still ask first.
- Stop clears whatever waits.

## Why this way

Chosen over a native loopback recorder (WASAPI or a macOS tap through a helper), which would need a native build per platform, and over a virtual audio device, which the person would have to install. Electron 39 and later takes the sound with the CoreAudio tap on macOS and WASAPI loopback on Windows, and Chromium’s `restrictOwnAudio` (shipped in Chrome 140, Windows and macOS) leaves the page’s own audio out.

Sources:

- https://www.electronjs.org/docs/latest/api/desktop-capturer
- https://groups.google.com/a/chromium.org/g/blink-dev/c/5SZfg29iwPc

## Not tested yet

Nothing here has been heard on a real Windows PC or Mac. On macOS 14.2 and later, the build has `NSAudioCaptureUsageDescription`, and the first use asks for permission. Linux isn’t supported: Chromium doesn’t leave the page’s own audio out there.
