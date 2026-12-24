const $ = (id) => document.getElementById(id);
const input = $("prompt");
const panel = $("bar");
const closeReply = $("close-reply");
let practice = "";
const lastBarButton = () => ($("go").hidden ? $("gear") : $("go"));
const wave = new Wave($("wave"));
// Lines of an answer being read aloud, and whether the microphone is muted.
let speaking = 0;
let muted = false;
// Requests waiting their turn.
let queuedCount = 0;
closeReply.append(draw("close"));
$("go").append(draw("mic"));
$("stop").append(draw("stop"));

let prefs,
  lesson,
  // What the bar is doing. Only the main process changes it, except for a
  // voice session that is starting here.
  mode = "idle",
  said = "",
  hint = "",
  over = false,
  voice = false,
  audioReady = false,
  busy = false,
  stream,
  context,
  audioTimer,
  doneTimer,
  recordTimer,
  recorder,
  display,
  opening,
  displayVersion = 0,
  version = 0;
const video = document.createElement("video");
video.muted = true;

// The window is transparent, so it must never be larger than what is drawn.
// Grow it before the bar grows and shrink it after, or the edges are cut off.
let size = { width: 240, height: 42 },
  shrink;
const measure = document.createElement("canvas").getContext("2d");
function wantedWidth() {
  if (!$("sheet").hidden || !$("settings").hidden) return 352;
  // Pointing at the bar shows Settings in the field's room. Growing from the
  // center would move the microphone out from under the pointer.
  if (mode === "idle" && (!hint || input.value)) return input.value ? 320 : 240;
  if (mode === "listening" && !said) return 190;
  const style = getComputedStyle(input);
  measure.font = style.font || style.fontSize + " sans-serif";
  const extra = { listening: 180, paused: 88 + $("carry").offsetWidth };
  return Math.min(
    400,
    Math.max(
      220,
      Math.ceil(measure.measureText(said || hint).width) + (extra[mode] || 118),
    ),
  );
}
function resize(width, height) {
  if (width === size.width && height === size.height) return;
  size = { width, height };
  sky.send("resize", width, height);
}
function fit() {
  setRoom();
  const width = wantedWidth();
  panel.style.width = width + "px";
  const height = panel.offsetHeight;
  if (!height) return;
  resize(Math.max(width, size.width), Math.max(height, size.height));
  clearTimeout(shrink);
  shrink = setTimeout(() => resize(width, panel.offsetHeight || height), 430);
}
new ResizeObserver(fit).observe(panel);
// Moving to a shorter display can leave the panel itself unchanged. Fit
// open pages on a screen change and read the work area when opening one.
function setRoom() {
  const room = Math.max(160, (screen.availHeight || 800) - 24);
  panel.style.setProperty("--room", room + "px");
}
setRoom();
screen.addEventListener?.("change", fit);

function announce(text) {
  if ($("live").textContent !== text) $("live").textContent = text;
}
function refresh() {
  const typed = !!input.value.trim();
  const idle = mode === "idle";
  const running =
    voice || busy || ["listening", "working", "waiting"].includes(mode);
  const recording = mode === "recording";
  panel.classList.toggle(
    "wide",
    idle && (over || typed || !$("settings").hidden),
  );
  panel.classList.toggle("listening", mode === "listening");
  panel.classList.toggle("heard", mode === "listening" && !!said);
  input.hidden = !idle;
  const hasReply = !$("sheet").hidden && $("sheet").dataset.kind === "reply";
  input.placeholder = lesson
    ? lesson.editor
      ? tr("Edit workflow…")
      : tr("Learning · {count}/8", { count: lesson.count })
    : hasReply
      ? tr("Ask a follow-up…")
      : hint || (prefs?.oneWindow ? tr("One window only") : tr("Ask Opensky…"));
  closeReply.hidden = !!lesson || !hasReply || !idle || running;
  closeReply.title = tr("Close");
  closeReply.setAttribute("aria-label", closeReply.title);
  $("words").hidden = idle || (mode === "listening" && !said);
  $("words").textContent = said;
  $("rec").hidden = !recording;
  // Off unless they turn it on: while a voice request runs, the ridge stays
  // to show that Opensky still hears them, moves with its own voice when it
  // reads an answer aloud, and a button mutes the microphone in place.
  const liveBar = !!prefs?.liveBar && voice;
  const talking = liveBar && speaking > 0;
  const showWave =
    mode === "listening" ||
    talking ||
    (liveBar && ["working", "waiting"].includes(mode));
  panel.classList.toggle("live", liveBar && mode !== "listening");
  panel.classList.toggle("speaking", talking);
  panel.classList.toggle("muted", liveBar && muted);
  $("wave").hidden = !showWave;
  $("mute").hidden = !liveBar;
  $("next").hidden = !queuedCount;
  $("next").textContent = "+" + queuedCount;
  $("next").title = tr("{count} waiting", { count: queuedCount });
  $("mute").replaceChildren(draw(muted ? "micOff" : "mic"));
  $("mute").title = tr(muted ? "Unmute microphone" : "Mute microphone");
  $("mute").setAttribute("aria-label", $("mute").title);
  $("mute").setAttribute("aria-pressed", String(muted));
  $("gear").hidden = !idle || !!prefs?.wayland;
  const open = !$("settings").hidden;
  $("gear").replaceChildren(draw(open ? "close" : "gear"));
  $("gear").title = tr(open ? "Close" : "Settings");
  $("gear").setAttribute("aria-label", $("gear").title);
  $("carry").hidden = mode !== "paused";
  $("mark").hidden = !["working", "done"].includes(mode);
  $("mark").className = "st " + (mode === "done" ? "ok" : "go");
  $("stop").hidden = !(running || recording || lesson);
  // Typing works without a microphone. The button then sends what's written.
  const voiceOff =
    !!lesson || prefs?.oneWindow || prefs?.wayland || prefs?.voice === false;
  $("go").hidden =
    running || recording || ["paused", "done"].includes(mode)
      ? true
      : voiceOff && !typed;
  $("go").classList.toggle("mic", !typed);
  $("go").classList.toggle("stop", typed);
  $("go").replaceChildren(draw(typed ? "send" : "mic"));
  $("go").title = tr(typed ? "Send" : "Start listening");
  $("go").setAttribute("aria-label", $("go").title);
  if (showWave) wave.start();
  else wave.stop();
  fit();
}
function show(next, text = "") {
  clearTimeout(doneTimer);
  clearInterval(recordTimer);
  mode = next;
  said = text;
  hint = "";
  if (!["idle", "listening"].includes(next)) closeSheet();
  announce(next === "listening" ? tr("Listening") : text);
  refresh();
}
let updateRequest;
function answerUpdate(action = "dismiss") {
  if (updateRequest === undefined) return;
  sky.send("next", action, updateRequest);
  updateRequest = undefined;
}
function closeSheet() {
  answerUpdate();
  $("sheet").hidden = true;
  $("sheet").dataset.kind = "";
  $("sheet").replaceChildren();
}
function openSheet(kind, ...nodes) {
  // A replacement can arrive without first closing the old sheet.
  answerUpdate();
  if (!$("settings").hidden) closeSettings();
  $("sheet").replaceChildren(...nodes.filter(Boolean));
  $("sheet").dataset.kind = kind;
  $("sheet").hidden = false;
  $("sheet").scrollTop = 0;
  refresh();
}

// Replies are data. Only bold, lists and web addresses get any formatting.
function inline(text) {
  return text
    .split(/(\*\*[^*\n]+\*\*|https:\/\/[^\s<>"”)\]]+[^\s<>"”)\].,;:!?])/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4
        ? h("b", null, part.slice(2, -2))
        : part.startsWith("https://")
          ? h(
              "a",
              {
                role: "link",
                tabindex: "0",
                onclick: () => sky.invoke("openLink", part).catch(fail),
                onkeydown: (e) => e.key === "Enter" && e.currentTarget.click(),
              },
              part,
            )
          : part,
    );
}
function reply(text) {
  const node = h(".reply", { tabindex: "0", dir: "auto", lang: input.lang });
  let list;
  for (const line of text.split("\n")) {
    const item = /^\s*(?:([-*•])|\d+[.)])\s+(.+)/.exec(line);
    if (item) {
      const kind = item[1] ? "ul" : "ol";
      if (list?.localName !== kind) node.append((list = h(kind)));
      list.append(h("li", null, ...inline(item[2])));
      continue;
    }
    list = null;
    const plain = line.trim().replace(/^#{1,6}\s+/, "");
    if (plain) node.append(h("p", null, ...inline(plain)));
  }
  return node;
}
// Keep the scroll container and unchanged paragraphs while the answer grows.
// Replacing the sheet on each update drops keyboard focus and text selection.
function showReply(text) {
  const next = reply(text);
  const current = document.querySelector("#sheet .reply");
  if (!current) return openSheet("reply", next);
  const top = current.scrollTop;
  const focused = current.contains(document.activeElement);
  current.lang = next.lang;
  let index = 0;
  for (const child of [...next.children]) {
    const old = current.children[index++];
    if (!old) current.append(child);
    else if (!old.isEqualNode(child)) old.replaceWith(child);
  }
  while (current.children.length > index) current.lastChild.remove();
  if (focused && !current.contains(document.activeElement))
    current.focus({ preventScroll: true });
  current.scrollTop = top;
  refresh();
}
// A problem or a decision. The main process sends the words and names the
// action behind each button. Nothing here can approve anything.
function notice({
  title,
  text,
  left,
  right,
  progress,
  updateRequest: request,
}) {
  mode = "idle";
  said = "";
  const button = (kind, b) =>
    btn(kind, b.label, () => {
      if (request !== undefined) {
        if (request !== updateRequest) return;
        answerUpdate(b.act);
      }
      closeSheet();
      refresh();
      if (request !== undefined) return;
      if (b.act === "settings") openSettings(b.page);
      else if (b.act === "mic") sky.invoke("permissions", "mic").catch(fail);
      else sky.send("next", b.act);
    });
  const buttons = [left && button("sec", left), right && button("pri", right)];
  openSheet(
    "notice",
    h("b.sh", null, title),
    h("p.sp2", { dir: "auto" }, text),
    progress !== undefined &&
      h(".prog", null, h("i", { style: `width:${progress}%` })),
    (left || right) && two(...buttons.filter(Boolean)),
  );
  updateRequest = request;
  announce(title + ". " + text);
}
// Something to say when the bar has nothing else to show. It never covers a
// reply, a problem or Settings, and never interrupts listening.
let offered,
  closing,
  settled = false;
function offer(data = offered) {
  offered = data;
  if (!data || !settled) return;
  if (lesson || voice || busy || starting !== undefined || mode !== "idle")
    return;
  if (!$("settings").hidden || !$("sheet").hidden || input.value.trim()) return;
  offered = undefined;
  notice(data);
  $("sheet").dataset.kind = "offer";
  closing = data.close;
  if (data.seen) sky.send("next", data.seen);
}
function fail(e) {
  notice({
    title: tr("That didn’t work"),
    text: tr(reason(e)),
    right: { label: tr("OK"), act: "dismiss" },
  });
}
function finish({ kind, text, notice: problem }) {
  clearTimeout(startErrorTimer);
  // Its own voice was heard: carry on as before, with nothing to show.
  if (kind === "quiet") return show(voice ? "listening" : "idle");
  if (kind === "notice") return notice(problem);
  if (kind === "paused") return show("paused", text);
  if (kind === "missed" && !text) return show(voice ? "listening" : "idle");
  if (kind === "missed" || kind === "note") {
    show("idle");
    hint = text;
    announce(text);
    doneTimer = setTimeout(() => {
      show(voice ? "listening" : "idle");
    }, 5000);
    return refresh();
  }
  if (kind === "reply") {
    show(voice ? "listening" : "idle");
    showReply(text);
    return announce(text);
  }
  show("done", text);
  doneTimer = setTimeout(() => {
    if (mode === "done") show(voice ? "listening" : "idle");
  }, 2000);
}

panel.onmouseenter = () => {
  over = true;
  refresh();
};
panel.onmouseleave = () => {
  over = false;
  refresh();
};
input.oninput = () => {
  refresh();
  if (!lesson && !prefs?.wayland && input.value.length === 1) sky.send("warm");
};
$("gear").onfocus = () => {
  over = true;
  refresh();
};
$("gear").onblur = () => {
  over = panel.matches(":hover");
  refresh();
};
function releaseDisplay() {
  displayVersion++;
  lastSample = null;
  pendingFrame?.finish();
  if (recorder?.state === "recording") recorder.stop();
  const current = display;
  display = null;
  opening = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  current?.getTracks().forEach((t) => t.stop());
}
function reset() {
  version++;
  hush();
  dropLive();
  releaseDisplay();
  clearTimeout(audioTimer);
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  computerTrack?.stop();
  computerTrack = null;
  soundMixer?.close();
  soundMixer = null;
  voice = audioReady = busy = waiting = muted = false;
  if (!["idle", "done", "paused"].includes(mode)) show("idle");
  refresh();
  standby();
}
// Wake with a sound: while no request is listening, the microphone stays
// open for the chosen snap or whistle. Its blocks go only to Opensky's own
// main process on this computer, which checks them and keeps nothing.
let standbyStream = null;
let standbyContext = null;
let standbyStarting = false;
// Teaching a sound listens the same way, even before the setting is on.
let teaching = false;
let teachState = null;
const standbyWanted = () =>
  !!(prefs && (prefs.standby || teaching) && !voice && !prefs.wayland);
async function standby() {
  if (!standbyWanted()) return stopStandby();
  if (standbyStream || standbyStarting) return;
  if (!["ready", "test"].includes(prefs.permissions?.mic)) return;
  standbyStarting = true;
  let mic, context;
  try {
    // Noise suppression would remove the very sounds this listens for.
    // Echo cancellation still takes out what this computer plays.
    mic = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    if (!standbyWanted()) throw Error("Not wanted");
    context = new AudioContext({ sampleRate: 16000 });
    await context.audioWorklet.addModule("audio.js");
    if (!standbyWanted()) throw Error("Not wanted");
    const node = new AudioWorkletNode(context, "pcm");
    node.port.onmessage = ({ data }) => {
      if (standbyStream === mic && !voice) sky.send("standby-audio", data);
    };
    context
      .createMediaStreamSource(mic)
      .connect(node)
      .connect(context.destination);
    mic.getAudioTracks()[0].onended = stopStandby;
    [standbyStream, standbyContext] = [mic, context];
    await context.resume();
  } catch {
    if (standbyStream !== mic) {
      context?.close();
      mic?.getTracks().forEach((t) => t.stop());
    } else stopStandby();
  } finally {
    standbyStarting = false;
  }
  // Something changed while it was starting.
  if (standbyWanted() !== !!standbyStream) standby();
}
function stopStandby() {
  standbyContext?.close();
  standbyContext = null;
  standbyStream?.getTracks().forEach((t) => t.stop());
  standbyStream = null;
}
// This computer's own sound, when they turned that on, and what mixes it in.
let computerTrack = null;
let soundMixer = null;
// Two-way voice: one call at a time, which the main process can end.
let liveCall = null;
function dropLive() {
  liveCall?.close();
  liveCall = null;
}
async function startLive(track, v) {
  const call = new LiveCall(track, {
    offer: async (sdp) => {
      const reply = await sky.invoke("live-offer", sdp);
      return v === version && liveCall === call ? (reply?.sdp ?? null) : null;
    },
    event: (msg) => liveCall === call && sky.send("live-event", msg),
    ended: () => liveCall === call && sky.send("live-event", { type: "ended" }),
    play: (media) => {
      const audio = new Audio();
      audio.srcObject = media;
      audio.play().catch(() => {});
      return () => {
        audio.pause();
        audio.srcObject = null;
      };
    },
  });
  liveCall = call;
  call.mute(muted);
  try {
    if (!(await call.start()) && liveCall === call) liveCall = null;
  } catch {
    if (liveCall !== call) return;
    dropLive();
    // Regular voice is already listening. The main process says so.
    sky.send("live-event", { type: "failed" });
  }
}
async function startVoice(automatic, trialId) {
  const v = version;
  const session = await sky.invoke("voice", automatic, trialId);
  if (v !== version || !session) return;
  voice = true;
  // A request has its own microphone. Listening for a sound waits.
  stopStandby();
  show("listening");
  const mic = await navigator.mediaDevices
    .getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    })
    .catch((cause) => {
      throw Error(micTrouble(cause), { cause });
    });
  if (v !== version) {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = mic;
  // Also take out sound this computer plays, like a video or music, not just
  // Opensky's own. Older versions of Electron keep the usual echo cancellation.
  const input = mic.getAudioTracks()[0];
  if (input?.getCapabilities?.().echoCancellation?.includes?.("all"))
    await input.applyConstraints({ echoCancellation: "all" }).catch(() => {});
  if (v !== version) return;
  function audioFailed() {
    if (v !== version) return;
    sky.send("stop", "microphone");
    // Drop queued audio and release capture before the main process replies.
    reset();
  }
  const track = mic.getAudioTracks()[0];
  if (!track || track.readyState === "ended") return audioFailed();
  track.onended = audioFailed;
  // Off by default: the AI also hears this computer. Only the AI: the
  // regular path below never gets it, so a video can't start a request.
  if (session.sound) {
    const sound = await computerSound(navigator.mediaDevices);
    if (v !== version) {
      sound?.stop();
      return;
    }
    computerTrack = sound;
  }
  // Two-way voice rides on the same microphone. The regular path below
  // keeps running, for spoken answers to a question and for the sound that
  // closes Opensky, and takes over if the call can't be made.
  if (session.live) {
    let heard = track;
    if (computerTrack && session.sound === "call") {
      soundMixer = new AudioContext();
      heard = mixSound(soundMixer, track, computerTrack);
    }
    startLive(heard, v);
  }
  // Even complete silence produces a block every 20 ms. Start the deadline
  // after permission is granted, and avoid scheduling a timer per block.
  let lastBlock = performance.now();
  function checkAudio() {
    if (v !== version) return;
    const remaining = 5000 - (performance.now() - lastBlock);
    if (remaining <= 0) return audioFailed();
    audioTimer = setTimeout(checkAudio, remaining);
  }
  checkAudio();
  const rate = session.rate || 24000;
  context = new AudioContext({ sampleRate: rate });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.onprocessorerror = audioFailed;
  processor.port.onmessage = ({ data }) => {
    if (!voice || v !== version) return;
    if (data?.byteLength !== rate / 25) return audioFailed();
    lastBlock = performance.now();
    if (!audioReady) {
      audioReady = true;
      refresh();
    }
    // Muted sends silence of the same length, so every listener keeps its
    // timing and a sentence cut off by Mute still ends. No sound leaves.
    const block = muted ? new ArrayBuffer(data.byteLength) : data;
    if (!(prefs?.liveBar && speaking)) wave.set(muted ? 0 : loudness(block));
    sky.send("audio", block);
  };
  context
    .createMediaStreamSource(stream)
    .connect(processor)
    .connect(context.destination);
  // This computer's sound goes separately, so only the AI gets it: never the
  // sound that closes Opensky, and never an answer to one of its questions.
  if (computerTrack && session.sound === "stream") {
    const heard = new AudioWorkletNode(context, "pcm");
    heard.port.onmessage = ({ data }) => {
      if (voice && v === version && data?.byteLength === rate / 25)
        sky.send(
          "computer-audio",
          muted ? new ArrayBuffer(data.byteLength) : data,
        );
    };
    context
      .createMediaStreamSource(new MediaStream([computerTrack]))
      .connect(heard)
      .connect(context.destination);
  }
  await context.resume();
  if (v === version && session.capture) {
    try {
      await capture();
    } catch (error) {
      // Cancelling one screen request leaves the microphone running.
      if (error !== screenCancelled) throw error;
    }
  }
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (input.value.trim()) {
    clearTimeout(startErrorTimer);
    closeSheet();
    // Keep a rejected edit in place. Only the main process can end review.
    if (lesson?.editor) sky.send("command", input.value, lesson.editor);
    else {
      sky.send("command", input.value);
      input.value = "";
    }
    refresh();
  } else if (lesson || prefs?.wayland || prefs?.voice === false) return;
  else if (voice) sky.send("stop");
  else await beginVoice();
};
// A second press while voice is still connecting would open another
// microphone that Stop never releases.
let starting;
// Stop clears the bar before a startup error shows. Only a new message or
// request may replace that error.
let startErrorTimer;
async function beginVoice(automatic = false, trialId) {
  if (lesson || starting === version) return;
  clearTimeout(startErrorTimer);
  if ($("sheet").dataset.kind === "offer") closeSheet();
  const requested = (starting = version);
  try {
    await startVoice(automatic, trialId);
  } catch (e) {
    // Stop can close the AudioContext while addModule is still loading.
    // A cancelled start must never shut down the next recording.
    if (requested !== version) return;
    sky.send("stop");
    startErrorTimer = setTimeout(() => fail(e), 60);
  } finally {
    if (starting === requested) starting = undefined;
  }
}
// The bar was just opened. Listen, unless there's something to read first or
// the microphone isn't allowed yet. Opening the bar never asks for that.
let opened = false,
  // From opening until the first words. Typing is still possible then.
  waiting = false;
async function listenOnOpen() {
  if (!opened || !settled) return;
  opened = false;
  if (
    lesson ||
    prefs.oneWindow ||
    !prefs.onboarded ||
    !prefs.configured ||
    !prefs.autoListen
  )
    return;
  if (!["ready", "test"].includes(prefs.permissions.mic)) return;
  if (voice || busy || mode !== "idle" || input.value) return;
  if (!$("settings").hidden || !$("sheet").hidden) return;
  waiting = true;
  await beginVoice(true);
}
// Typing instead of speaking goes into the bar and stops listening.
function typeInstead(e) {
  const paused = mode === "paused";
  if (!waiting && !paused && !(mode === "listening" && !said)) return;
  if (e.metaKey || e.ctrlKey || e.altKey || [...e.key].length !== 1) return;
  if (e.key === " " && e.target.closest?.("button")) return;
  e.preventDefault();
  if (paused) show("idle");
  // After a pause the microphone can still be on.
  if (!paused || voice) {
    reset();
    sky.send("stop");
  }
  input.value += e.key;
  refresh();
  input.focus();
}
closeReply.onclick = () => {
  if (closeReply.hidden || $("sheet").dataset.kind !== "reply") return;
  closeSheet();
  refresh();
  sky.send("hide");
};
$("stop").onclick = () => sky.send("stop");
$("carry").onclick = () => sky.send("next", "carry");
document.onkeydown = (e) => {
  if (e.isComposing) return;
  // Sending clears the prompt and turns Send into the microphone button.
  // A held Enter on either control must not toggle voice.
  if (
    e.key === "Enter" &&
    e.repeat &&
    (e.target === input || e.target === $("go"))
  )
    return e.preventDefault();
  // The practice buttons are in a separate window. Cross over only at
  // the ends of the idle bar, leaving the usual Tab order intact inside it.
  if (
    practice &&
    e.key === "Tab" &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    mode === "idle" &&
    !voice &&
    !busy &&
    $("settings").hidden &&
    $("sheet").hidden &&
    e.target === (e.shiftKey ? input : lastBarButton())
  ) {
    e.preventDefault();
    return sky.send("next", e.shiftKey ? "practice:last" : "practice");
  }
  if (e.key !== "Escape") return typeInstead(e);
  if (!$("settings").hidden) settingsBack();
  else if (lesson) sky.send("stop");
  else if (!$("sheet").hidden) {
    const { kind } = $("sheet").dataset;
    if (kind === "notice" && updateRequest === undefined)
      sky.send("next", "dismiss");
    if (kind === "offer" && closing) sky.send("next", closing);
    closeSheet();
    refresh();
  } else sky.send("hide");
};
const screenCancelled = Error("Cancelled");
function capture() {
  if (opening) return opening;
  if (display) return Promise.resolve();
  const v = displayVersion;
  opening = (async () => {
    // Chromium keeps to a frame rate by dropping frames, even the last one
    // before the screen goes still. Then every picture is an old one.
    const s = await navigator.mediaDevices
      .getDisplayMedia({ video: true, audio: false })
      .catch((cause) => {
        // The source can fail even when Windows already allows sharing.
        throw Error(
          prefs?.platform === "win32" && cause?.name === "NotReadableError"
            ? "Opensky couldn’t see the screen. Check screen capture in Windows Settings."
            : "Opensky couldn’t see the screen.",
          { cause },
        );
      });
    if (v !== displayVersion) {
      s.getTracks().forEach((t) => t.stop());
      throw screenCancelled;
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s === display) sky.send("stop");
    };
    video.srcObject = s;
    await video.play();
    if (v !== displayVersion) throw screenCancelled;
    opening = null;
  })().catch((error) => {
    if (v !== displayVersion) throw screenCancelled;
    releaseDisplay();
    throw error;
  });
  return opening;
}
const frameCanvas = document.createElement("canvas");
let lastSample,
  pendingFrame,
  captureEpoch = 0;

// Live samples about once a second. A burst of video frames is a hint
// that the monitor may still be presenting a scroll when the user asks.
function noteSample(track, previous) {
  try {
    if (
      track.getSettings().displaySurface !== "monitor" ||
      track.readyState !== "live" ||
      track.muted
    )
      return;
    const count = video.getVideoPlaybackQuality().totalVideoFrames;
    if (!Number.isSafeInteger(count) || count < 1) return;
    const at = performance.now();
    const elapsed = previous && at - previous.at;
    const moving =
      previous?.track === track &&
      elapsed >= 800 &&
      elapsed <= 1500 &&
      count - previous.count >= 8;
    lastSample = { track, at, count, moving };
  } catch {
    // Missing playback metadata leaves ordinary sampling unchanged.
  }
}

// The first callback can still present the old page. A still desktop
// might never produce another frame, so bound the wait before drawing.
function waitForMonitor(track) {
  const { promise, resolve } = Promise.withResolvers();
  const wait = { track, promise, finish };
  pendingFrame = wait;
  let callback,
    remaining = 2;
  const timer = setTimeout(finish, 120);
  function finish() {
    if (pendingFrame !== wait) return;
    pendingFrame = null;
    clearTimeout(timer);
    try {
      if (callback != null) video.cancelVideoFrameCallback(callback);
    } catch {
      // A track can disappear before the timer fires. Ignore late callbacks.
    }
    resolve();
  }
  function next() {
    if (pendingFrame !== wait) return;
    try {
      callback = video.requestVideoFrameCallback(() =>
        --remaining ? next() : finish(),
      );
    } catch {
      finish();
    }
  }
  next();
  return wait;
}
async function media(kind, arg, fresh = false, windowOnly = false, hidden) {
  if (fresh) {
    // Bind every GNOME recording to a new verified source. Leave the voice
    // session and any newer recording alone on failure or cancellation.
    releaseDisplay();
    const current = displayVersion;
    try {
      return await media(kind, arg, false, false, hidden);
    } finally {
      if (current === displayVersion) releaseDisplay();
    }
  }
  const current = displayVersion,
    epoch = captureEpoch;
  await capture();
  if (current !== displayVersion) throw screenCancelled;
  if (
    windowOnly &&
    display.getVideoTracks()[0]?.getSettings?.().displaySurface !== "window"
  ) {
    releaseDisplay();
    throw Error(
      "Focus the window, open the bar with your shortcut and type “use this window”.",
    );
  }
  const previous = lastSample;
  lastSample = null;
  if (!windowOnly && kind === "frame" && arg === "listening")
    noteSample(display.getVideoTracks()[0], previous);
  if (!windowOnly && kind === "frame" && arg === "request") {
    if (epoch !== captureEpoch) throw screenCancelled;
    let wait = pendingFrame;
    if (
      !wait &&
      previous?.moving &&
      performance.now() - previous.at <= 1500 &&
      previous.track === display.getVideoTracks()[0] &&
      typeof video.requestVideoFrameCallback === "function" &&
      typeof video.cancelVideoFrameCallback === "function"
    )
      wait = waitForMonitor(previous.track);
    if (wait) {
      await wait.promise;
      if (
        current !== displayVersion ||
        epoch !== captureEpoch ||
        display?.getVideoTracks()[0] !== wait.track ||
        wait.track.readyState !== "live" ||
        wait.track.muted
      )
        throw screenCancelled;
    }
  }
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, arg * 1000);
    });
    return blob.arrayBuffer();
  }
  const { videoWidth: w, videoHeight: h } = video;
  const full = { x: 0, y: 0, width: w, height: h };
  if (kind === "zoom") return detailSample(frameCanvas, video, arg, hidden);
  if (kind !== "crop")
    return drawScreen(frameCanvas, video, full, false, hidden, full);
  const c = document.createElement("canvas");
  const r = arg;
  c.width = Math.max(1, Math.round((w * r.w) / 1000));
  c.height = Math.max(1, Math.round((h * r.h) / 1000));
  c.getContext("2d").drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    (w * r.w) / 1000,
    (h * r.h) / 1000,
    0,
    0,
    c.width,
    c.height,
  );
  const area = { x: (w * r.x) / 1000, y: (h * r.y) / 1000 };
  blackOut(
    c.getContext("2d"),
    hidden,
    full,
    area,
    c.width / ((w * r.w) / 1000),
  );
  return c.toDataURL();
}
function record(seconds) {
  const started = performance.now();
  const clock = (s) =>
    Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  const tick = () => {
    said = tr("Recording, {now} of {total}", {
      now: clock(
        Math.min(seconds, Math.floor((performance.now() - started) / 1000)),
      ),
      total: clock(seconds),
    });
    refresh();
  };
  show("recording");
  tick();
  announce(said);
  recordTimer = setInterval(tick, 500);
}
// Answers read aloud, with voices on this computer only. Nothing is sent
// anywhere to be spoken.
$("mute").onclick = () => {
  muted = !muted;
  liveCall?.mute(muted);
  announce(tr(muted ? "Microphone muted" : "Microphone on"));
  refresh();
};
// Browser voices give no sound level, so the ridge rises at each word.
function wordPulse() {
  if (!prefs?.liveBar) return;
  wave.set(0.7);
  setTimeout(() => speaking && wave.set(0.2), 140);
}
function voiceFor(language) {
  const local = speechSynthesis.getVoices().filter((v) => v.localService);
  const want = (language || prefs?.locale || navigator.language || "en")
    .toLowerCase()
    .split("-")[0];
  return (
    local.find((v) => v.lang.toLowerCase().startsWith(want) && v.default) ||
    local.find((v) => v.lang.toLowerCase().startsWith(want))
  );
}
function speak(lines) {
  if (!globalThis.speechSynthesis || !Array.isArray(lines)) return;
  const chosen = voiceFor(prefs?.language);
  if (!chosen) return;
  for (const line of lines) {
    const utterance = new SpeechSynthesisUtterance(String(line));
    utterance.voice = chosen;
    utterance.lang = chosen.lang;
    utterance.onstart = () => {
      if (speaking++ === 0) sky.send("speaking", true);
      refresh();
    };
    utterance.onboundary = wordPulse;
    utterance.onend = utterance.onerror = () => {
      speaking = Math.max(0, speaking - 1);
      if (speaking === 0 && !speechSynthesis.pending)
        sky.send("speaking", false);
      refresh();
    };
    speechSynthesis.speak(utterance);
  }
}
function hush() {
  if (!globalThis.speechSynthesis) return;
  speechSynthesis.cancel();
  if (speaking) sky.send("speaking", false);
  speaking = 0;
  refresh();
}
sky.on("ui", async (name, data) => {
  switch (name) {
    case "speak":
      speak(data);
      break;
    case "hush":
      hush();
      break;
    case "teach":
      teachState = data;
      teaching = !!data && !data.done && !data.error;
      standby();
      if (page === "voice") applyPrefs(prefs);
      break;
    case "prefs":
      applyPrefs(data);
      break;
    case "open":
      openSettings(data);
      break;
    case "practice":
      if (!data) {
        if ($("live").textContent === practice) announce("");
        input.removeAttribute("aria-description");
        practice = "";
        break;
      }
      practice = [
        data.title,
        data.text,
        tr("Press Shift+Tab for {button}.", { button: data.button }),
      ].join(" ");
      input.setAttribute("aria-description", practice);
      announce(practice);
      break;
    case "focus":
      if ($("settings").hidden)
        (practice && data === "last" ? lastBarButton() : input).focus();
      break;
    case "opened":
      // Opening the bar again starts something new.
      if (mode === "paused") show("idle");
      opened = true;
      listenOnOpen();
      break;
    case "draft":
      input.value = data;
      refresh();
      break;
    case "lesson":
      if (!data) {
        if (lesson?.editor) input.value = "";
        if ($("sheet").dataset.kind === "reply") closeSheet();
      }
      lesson = data;
      if (lesson?.editor) {
        input.value = lesson.draft;
        input.focus();
      }
      refresh();
      break;
    case "listen":
      if (!voice) beginVoice(false, data);
      // Carry on can arrive before the first transcript, with the mic still on.
      else if (mode === "paused") show("listening");
      break;
    case "review":
      // The question has its own window, right on top of the bar.
      if (data) show("waiting", tr("Waiting for you"));
      else if (mode === "waiting") show(voice ? "listening" : "working");
      break;
    case "status":
      clearTimeout(startErrorTimer);
      if (mode === "waiting" || mode === "recording") break;
      if (voice) waiting = false;
      show("working", data);
      break;
    case "listening":
      if (voice) show("listening");
      break;
    case "answering": {
      clearTimeout(startErrorTimer);
      // A reply that is still being written.
      mode = "working";
      said = tr("Answering");
      showReply(data);
      break;
    }
    case "queued": {
      const list = Array.isArray(data?.list) ? data.list : [];
      if (data?.full) announce(tr("Three requests are already waiting."));
      else if (list.length > queuedCount)
        announce(tr("Next: {request}", { request: String(list.at(-1)) }));
      queuedCount = list.length;
      refresh();
      break;
    }
    case "partial":
      if (mode === "listening") {
        waiting = false;
        said = data;
        refresh();
      }
      break;
    case "record":
      record(data);
      break;
    case "end":
      finish(data);
      break;
    case "busy":
      busy = data;
      if (!busy && ["working", "recording", "waiting"].includes(mode))
        show(voice ? "listening" : "idle");
      refresh();
      break;
    case "offer":
      // Nothing to offer any more, for example after a rejected update.
      if (!data && $("sheet").dataset.kind === "offer") closeSheet();
      offer(data ?? null);
      break;
    case "update":
      // Progress stays where it is. Closing it doesn't stop the download.
      if ($("sheet").dataset.kind === "update")
        $("sheet").querySelector(".prog i").style.width = data.percent + "%";
      else if (!data.percent) {
        notice({ ...data, progress: 0 });
        $("sheet").dataset.kind = "update";
      }
      break;
    case "reset":
      reset();
      break;
    case "live":
      // Nothing means regular voice takes over; otherwise a message for the call.
      if (data) liveCall?.send(data);
      else dropLive();
      break;
    case "release":
      // A previous task can finish while the microphone is opening.
      releaseDisplay();
      break;
    case "cancel":
      captureEpoch++;
      pendingFrame?.finish();
      // Keep a ready stream for this voice session. A pending open belongs
      // to the cancelled command and must not hold up its replacement.
      if (opening) releaseDisplay();
      else if (recorder?.state === "recording") recorder.stop();
      break;
    case "media":
      try {
        sky.send(
          "result",
          data.id,
          await media(
            data.kind,
            data.arg,
            data.fresh,
            data.windowOnly,
            data.hidden,
          ),
        );
      } catch (e) {
        sky.send("result", data.id, null, e.message);
      }
  }
});
