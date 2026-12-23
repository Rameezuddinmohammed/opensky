// Off by default: what this computer plays, for an AI that hears directly,
// while voice is on. Chromium takes the sound with the screen, so the
// picture is dropped at once. Opensky's own voice must be left out, or the
// AI would hear itself: without that promise from Chromium, nothing is used.
async function computerSound(media) {
  let taken;
  try {
    taken = await media.getDisplayMedia({
      video: true,
      audio: {
        restrictOwnAudio: true,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      systemAudio: "include",
    });
  } catch {
    return null;
  }
  for (const track of taken.getVideoTracks()) track.stop();
  const [sound] = taken.getAudioTracks();
  if (
    !sound ||
    sound.readyState === "ended" ||
    sound.getSettings?.().restrictOwnAudio !== true
  ) {
    for (const track of taken.getTracks()) track.stop();
    return null;
  }
  return sound;
}

// One track the AI hears: the microphone and this computer, side by side.
function mixSound(context, mic, sound) {
  const out = context.createMediaStreamDestination();
  context.createMediaStreamSource(new MediaStream([mic])).connect(out);
  // A little lower, so the person still stands out over loud music.
  const level = context.createGain();
  level.gain.value = 0.7;
  context
    .createMediaStreamSource(new MediaStream([sound]))
    .connect(level)
    .connect(out);
  return out.stream.getAudioTracks()[0];
}
if (typeof module !== "undefined") module.exports = { computerSound, mixSound };
