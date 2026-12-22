// {{TITLE}} engine: a canvas loop with a fixed 60 Hz update and interpolated
// rendering. No React: the island loads this with import() on Play and talks
// to it through start() and the callbacks. Pointer events cover mouse, touch
// and pen; arrow keys and Enter cover the keyboard.
import { SIZE } from "./rules.js";

const STEP = 1000 / 60;
const COLS = 4;

export function start(canvas, { cells, picked, onPick }) {
  const ctx = canvas.getContext("2d");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let focus = 0, pulse = 0, acc = 0, last = performance.now(), raf = 0, running = true;
  const rows = Math.ceil(SIZE / COLS);

  const resize = () => {
    const dpr = devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const cellAt = (x, y) => {
    const { width, height } = canvas.getBoundingClientRect();
    const c = Math.floor((x / width) * COLS), r = Math.floor((y / height) * rows);
    const i = r * COLS + c;
    return i >= 0 && i < SIZE ? i : -1;
  };

  const update = () => {
    if (!reduce) pulse = (pulse + 0.05) % (Math.PI * 2);
  };
  const render = () => {
    const { width, height } = canvas.getBoundingClientRect();
    const w = width / COLS, h = height / rows;
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < SIZE; i++) {
      const x = (i % COLS) * w, y = Math.floor(i / COLS) * h;
      const on = picked().includes(i);
      ctx.fillStyle = on ? "#6b3fd4" : "#2b2730";
      ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
      if (i === focus) {
        ctx.strokeStyle = "#ffd23f";
        ctx.lineWidth = 2 + (reduce ? 0 : Math.sin(pulse));
        ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
      }
      ctx.fillStyle = "#fff";
      ctx.font = `700 ${Math.round(h / 3)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(cells[i]), x + w / 2, y + h / 2);
    }
  };
  const frame = (now) => {
    if (!running) return;
    acc += Math.min(now - last, 250);
    last = now;
    while (acc >= STEP) {
      update();
      acc -= STEP;
    }
    render();
    raf = requestAnimationFrame(frame);
  };

  const onPointer = (e) => {
    const r = canvas.getBoundingClientRect();
    const i = cellAt(e.clientX - r.left, e.clientY - r.top);
    if (i >= 0) {
      focus = i;
      onPick(i);
    }
  };
  const onKey = (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLS, ArrowDown: COLS }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      focus = Math.min(SIZE - 1, Math.max(0, focus + move));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onPick(focus);
    }
  };
  // Pause when the tab is hidden; resume without a time jump.
  const onVisible = () => {
    running = !document.hidden;
    last = performance.now();
    if (running) raf = requestAnimationFrame(frame);
  };

  resize();
  addEventListener("resize", resize);
  canvas.addEventListener("pointerdown", onPointer);
  canvas.addEventListener("keydown", onKey);
  document.addEventListener("visibilitychange", onVisible);
  raf = requestAnimationFrame(frame);
  return () => {
    running = false;
    cancelAnimationFrame(raf);
    removeEventListener("resize", resize);
    canvas.removeEventListener("pointerdown", onPointer);
    canvas.removeEventListener("keydown", onKey);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
