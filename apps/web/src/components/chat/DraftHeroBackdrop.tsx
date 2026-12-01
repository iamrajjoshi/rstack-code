import { useTheme } from "~/hooks/useTheme";
import { observeResize } from "~/lib/observeResize";
import {
  BACKDROP_CELL_PX,
  BACKDROP_DOT_STRIDE,
  buildBackdropDots,
} from "./DraftHeroBackdrop.logic";

const DOT_PX = 2;
// Stepped rather than smooth: a slow tick keeps the canvas off the per-frame paint path.
const FRAME_MS = 100;

function attachBackdrop(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const style = getComputedStyle(canvas);
  const baseColor = style.color;
  const accentColor = style.getPropertyValue("--primary");
  let buffer: Float32Array | undefined;
  let width = 0;
  let height = 0;

  const draw = (seconds: number) => {
    if (width === 0 || height === 0) return;
    context.clearRect(0, 0, width, height);
    const { dots, count } = buildBackdropDots(
      Math.ceil(width / BACKDROP_CELL_PX),
      Math.ceil(height / BACKDROP_CELL_PX),
      seconds,
      buffer,
    );
    buffer = dots;
    for (let index = 0; index < count; index += 1) {
      const offset = index * BACKDROP_DOT_STRIDE;
      context.fillStyle = dots[offset + 3] ? accentColor : baseColor;
      context.globalAlpha = dots[offset + 2] ?? 0;
      context.fillRect(
        (dots[offset] ?? 0) * BACKDROP_CELL_PX,
        (dots[offset + 1] ?? 0) * BACKDROP_CELL_PX,
        DOT_PX,
        DOT_PX,
      );
    }
  };
  const now = () => performance.now() / 1000;
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const scale = window.devicePixelRatio || 1;
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.scale(scale, scale);
    draw(now());
  };

  resize();
  const stopObserving = observeResize(canvas, resize);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return stopObserving;
  const timer = window.setInterval(() => {
    if (!document.hidden) draw(now());
  }, FRAME_MS);
  return () => {
    window.clearInterval(timer);
    stopObserving();
  };
}

/** Dot-matrix landscape behind the new-thread screen, with slow waves rolling through it. */
export function DraftHeroBackdrop() {
  const { theme, resolvedTheme } = useTheme();
  return (
    <canvas
      // Remounts on a theme change so the dots are redrawn in the new colors.
      key={`${theme}:${resolvedTheme}`}
      ref={attachBackdrop}
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full text-ring opacity-60 forced-colors:hidden"
    />
  );
}
