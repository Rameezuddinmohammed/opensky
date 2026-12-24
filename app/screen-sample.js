// Both Electron's video frame and the Linux compositor supply native pixels.
// Keep the two edges inside the requested rectangle and return what we drew.
function detailRect(width, height, { x, y, w, h }) {
  const left = Math.ceil((width * x) / 1000);
  const top = Math.ceil((height * y) / 1000);
  const wide = Math.floor((width * (x + w)) / 1000) - left;
  const tall = Math.floor((height * (y + h)) / 1000) - top;
  if (!(
    wide > 0 &&
    tall > 0 &&
    left >= 0 &&
    top >= 0 &&
    left + wide <= width &&
    top + tall <= height
  ))
    throw Error("Invalid region");
  return {
    rect: { x: left, y: top, width: wide, height: tall },
    region: {
      x: (left * 1000) / width,
      y: (top * 1000) / height,
      w: (wide * 1000) / width,
      h: (tall * 1000) / height,
    },
  };
}

// Paint the hidden parts of the screen black: password managers, as fractions
// of the whole picture out of 1000. `rect` is the part of it drawn, in its
// pixels, and `scale` how much smaller it was drawn. Round outwards.
function blackOut(context, hidden, full, rect, scale) {
  if (!hidden?.length) return;
  context.save();
  context.fillStyle = "#000";
  for (const a of hidden) {
    const left = Math.floor(((full.width * a.x) / 1000 - rect.x) * scale),
      top = Math.floor(((full.height * a.y) / 1000 - rect.y) * scale);
    const right = Math.ceil(
        ((full.width * (a.x + a.w)) / 1000 - rect.x) * scale,
      ),
      bottom = Math.ceil(((full.height * (a.y + a.h)) / 1000 - rect.y) * scale);
    if (right > left && bottom > top)
      context.fillRect(left, top, right - left, bottom - top);
  }
  context.restore();
}

function drawScreen(canvas, source, rect, detail = false, hidden, full) {
  const { x, y, width, height } = rect;
  const scale = Math.min(1, 1440 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const context = canvas.getContext("2d");
  context.drawImage(source, x, y, width, height, 0, 0, w, h);
  blackOut(context, hidden, full ?? rect, rect, w / width);
  return canvas.toDataURL("image/jpeg", detail ? 0.92 : 0.78);
}

// Freeze just this frame while encoding both images. Only the close-up goes
// to the model. The overview stays local for focus and later click checks.
function detailSample(canvas, video, box, hidden) {
  const sample = new VideoFrame(video, { timestamp: 0 });
  try {
    const { displayWidth: width, displayHeight: height } = sample;
    const full = { x: 0, y: 0, width, height };
    const { rect, region } = detailRect(width, height, box);
    return {
      frame: drawScreen(canvas, sample, full, false, hidden, full),
      image: drawScreen(
        document.createElement("canvas"),
        sample,
        rect,
        true,
        hidden,
        full,
      ),
      region,
    };
  } finally {
    sample.close();
  }
}
if (typeof module !== "undefined")
  module.exports = { detailRect, drawScreen, detailSample, blackOut };
