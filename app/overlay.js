// Corner shapes follow the system, as in Opensky's other windows.
if (!/Mac/.test(navigator.platform))
  document.documentElement.classList.add("win");
if (navigator.platform.startsWith("Win"))
  document.documentElement.classList.add("windows");
// The full-screen window can be a fraction of a DIP wider than the monitor.
// Position its marks from the native pixel offset when supplied.
function overlayPoint({ x, y }, pixel) {
  if (pixel)
    return { x: pixel.x / devicePixelRatio, y: pixel.y / devicePixelRatio };
  return { x: (x * innerWidth) / 1000, y: (y * innerHeight) / 1000 };
}
const place = (el, left, top, width, height) =>
  Object.assign(el.style, {
    left: left + "px",
    top: top + "px",
    width: width + "px",
    height: height + "px",
  });
function add(action) {
  const el = document.createElement("div");
  el.className = "mark " + action;
  document.body.append(el);
  return el;
}
// A box stands a little outside its target, but never off the screen.
function drawBox(el, x, y, w, h) {
  const edge = 4;
  const left = Math.max(edge, x - 10);
  const top = Math.max(edge, y - 10);
  const right = Math.min(innerWidth - edge, x + w + 10);
  const bottom = Math.min(innerHeight - edge, y + h + 10);
  place(el, left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}
function drawLine(el, x, y, w, h) {
  place(el, x, y, w, h);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.innerHTML = '<line x2="100%" y2="100%"/>';
  el.append(svg);
}
const svgNS = "http://www.w3.org/2000/svg";
function shape(el, markup) {
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.innerHTML = markup;
  el.append(svg);
}
// From its tail at x, y to its head at x + w, y + h, in any direction. The
// head is drawn as two strokes, so it reads at any angle and on any page.
function drawArrow(el, x, y, w, h) {
  const pad = 14;
  const left = Math.min(x, x + w) - pad;
  const top = Math.min(y, y + h) - pad;
  place(el, left, top, Math.abs(w) + 2 * pad, Math.abs(h) + 2 * pad);
  const tail = { x: x - left, y: y - top };
  const head = { x: x + w - left, y: y + h - top };
  const angle = Math.atan2(head.y - tail.y, head.x - tail.x);
  const wing = (turn) =>
    `${head.x - 16 * Math.cos(angle + turn)},${head.y - 16 * Math.sin(angle + turn)}`;
  shape(
    el,
    `<polyline points="${tail.x},${tail.y} ${head.x},${head.y}"/>` +
      `<polyline points="${wing(0.5)} ${head.x},${head.y} ${wing(-0.5)}"/>`,
  );
}
// A ring a little outside the area it circles, as a pen would draw it.
function drawCircle(el, x, y, w, h) {
  drawBox(el, x, y, w, h);
  shape(el, '<ellipse cx="50%" cy="50%" rx="48%" ry="46%"/>');
}
// Opensky's own pointer, the peak of its logo. The tip is the exact place. It
// glides there from where it last was, on the curve and at the speed that
// cursor-motion.js works out, and dips as it presses.
let peak, peakAt, glide;
// Without frames to draw on (or with reduced motion), it goes straight there.
const still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? {
  matches: true,
};
function placePeak({ x, y }) {
  peak.style.transform = `translate(${x}px, ${y}px)`;
  peakAt = { x, y };
}
function movePointer(step, pixel) {
  const to = overlayPoint(step, pixel);
  if (!peak?.isConnected) {
    peak = document.createElement("div");
    peak.innerHTML =
      '<svg viewBox="12 20 102 80"><path d="M18 87 65 29q4-5 7 1l37 57-38-24z"/></svg>';
    peak.className = "pointer";
    // The script moves it, frame by frame.
    peak.style.transition = "none";
    document.body.append(peak);
    // The first time, it comes up from a little below.
    placePeak({ x: to.x + 40, y: to.y + 60 });
  }
  peak.className = step.slow ? "pointer slow" : "pointer";
  if (glide) cancelAnimationFrame(glide);
  const from = peakAt;
  const ms = Number.isFinite(step.ms) ? step.ms : 220;
  if (still.matches || ms <= 0 || !from) return placePeak(to);
  const start = performance.now();
  const frame = (now) => {
    const t = (now - start) / ms;
    placePeak(t >= 1 ? to : glidePoint(from, to, t));
    if (t < 1) glide = requestAnimationFrame(frame);
  };
  glide = requestAnimationFrame(frame);
}
// As it presses, a ring spreads from the tip, so the click is easy to see.
function tapPointer() {
  if (!peak) return;
  peak.classList.remove("tap");
  void peak.offsetWidth;
  peak.classList.add("tap");
  if (!peakAt || still.matches) return;
  const ring = document.createElement("div");
  ring.className = "press-ring";
  ring.style.left = peakAt.x + "px";
  ring.style.top = peakAt.y + "px";
  ring.addEventListener("animationend", () => ring.remove());
  document.body.append(ring);
}
// A drawing the person asked to keep stays until they clear the drawings.
sky.on("clear", (what) => {
  if (what?.drawings) return document.body.replaceChildren();
  for (const el of [...document.body.children])
    if (!el.classList.contains("kept")) el.remove();
});
sky.on("mark", (s, pixel) => {
  if (s.action === "pointer") return movePointer(s, pixel);
  if (s.action === "tap") return tapPointer();
  if (s.action === "numbers") {
    for (const el of [...document.body.children])
      if (!el.classList.contains("kept")) el.remove();
    for (const [i, { x, y }] of s.points.entries()) {
      const badge = add("number");
      badge.style.left = x + "px";
      badge.style.top = y + "px";
      badge.textContent = String(i + 1);
    }
    return;
  }
  const el = add(s.action);
  if (s.keep) el.classList.add("kept");
  const { x, y } = overlayPoint(s, pixel);
  if (s.action === "label") {
    place(el, x, y, 0, 0);
    return placeLabel(el, s, x, y);
  }
  const w = ((s.w || 0) * innerWidth) / 1000;
  const h = ((s.h || 0) * innerHeight) / 1000;
  if (s.action === "line") drawLine(el, x, y, w, h);
  else if (s.action === "arrow") drawArrow(el, x, y, w, h);
  else if (s.action === "circle") drawCircle(el, x, y, w, h);
  else drawBox(el, x, y, w, h);
  if (s.text) placeCaption(el, s.text);
});
