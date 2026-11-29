import { useTheme } from "~/hooks/useTheme";
import { observeResize } from "~/lib/observeResize";
import {
  BACKDROP_CELL_PX,
  BACKDROP_DOT_STRIDE,
  buildBackdropDots,
} from "./DraftHeroBackdrop.logic";

const DOT_PX = 2;

function draw(canvas: HTMLCanvasElement) {
  const { width, height } = canvas.getBoundingClientRect();
  const context = canvas.getContext("2d");
  if (!context || width === 0 || height === 0) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.scale(scale, scale);
  const style = getComputedStyle(canvas);
  const accentColor = style.getPropertyValue("--primary");
  const { dots, count } = buildBackdropDots(
    Math.ceil(width / BACKDROP_CELL_PX),
    Math.ceil(height / BACKDROP_CELL_PX),
  );
  for (let index = 0; index < count; index += 1) {
    const offset = index * BACKDROP_DOT_STRIDE;
    context.fillStyle = dots[offset + 3] ? accentColor : style.color;
    context.globalAlpha = dots[offset + 2] ?? 0;
    context.fillRect(
      (dots[offset] ?? 0) * BACKDROP_CELL_PX,
      (dots[offset + 1] ?? 0) * BACKDROP_CELL_PX,
      DOT_PX,
      DOT_PX,
    );
  }
}

function attachBackdrop(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  draw(canvas);
  return observeResize(canvas, () => draw(canvas));
}

/** Static dot-matrix landscape behind the new-thread screen, drawn once per size and theme. */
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
