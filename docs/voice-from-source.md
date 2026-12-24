# Voice when you run Opensky from source

An installed Opensky has its speech recognition built in. A copy you start with `npm start` doesn’t. `npm ci` and `npm start` never build or download the speech server, so local speech, dictation and **Only answer my voice** don’t work until you add it.

Without it:

- Signed in with ChatGPT, spoken requests still work, because ChatGPT hears you directly.
- Other AIs that need your speech turned into text show “Cannot reach whisper-server”.
- **Start dictation** says it needs speech recognition, and doesn’t start.
- **Only answer my voice** does nothing while your AI hears you directly.

Opensky looks for four files in `vendor/whisper/<system>-<architecture>`, for example `vendor/whisper/win-x64`: `whisper-server.exe`, `whisper-server-compat.exe`, `ggml-base-q5_1.bin` and `LICENSE`. On a Mac there is one program, `whisper-server`, and the folder is `mac-arm64` or `mac-x64`. Choose one of the two ways below to get them.

## Copy them from an installed Opensky

This needs no build tools. Install Opensky from the [releases page](https://github.com/saadkamal/opensky/releases), then quit it from the tray or menu bar, because both copies use the same settings. On Windows x64, in PowerShell, from the repository folder:

```powershell
New-Item -ItemType Directory -Force vendor\whisper\win-x64
Copy-Item "$env:LOCALAPPDATA\Programs\Opensky\resources\whisper\*" vendor\whisper\win-x64\
npm start
```

On a Mac with Apple silicon:

```sh
mkdir -p vendor/whisper/mac-arm64
cp /Applications/Opensky.app/Contents/Resources/whisper/* vendor/whisper/mac-arm64/
npm start
```

Use a release with the same speech model. [app/whisper.js](../app/whisper.js) names it.

## Build them

Install Git, CMake and a C++ toolchain: Visual Studio Build Tools with the C++ workload on Windows, or the Xcode Command Line Tools on a Mac. Then run:

```sh
npm run whisper
npm start
```

It builds the pinned [whisper.cpp](https://github.com/ggml-org/whisper.cpp) source and downloads the 60 MB model, which must match its checksum. The result stays in `vendor/`, so you do this once.

## Check that it works

**Settings → Voice** should say your speech is turned into text on this computer. Click in Notepad or TextEdit, open Opensky, say “start dictation”, then a sentence, then “stop dictation”.

On Linux, [run Whisper yourself](local.md#add-voice-with-whisper).
