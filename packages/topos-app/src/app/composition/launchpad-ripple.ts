interface Ripple {
  readonly x: number;
  readonly y: number;
  readonly startedAt: number;
}

const LIFETIME = 920;
const MAX_RIPPLES = 6;
const STEP = 8;
const GLYPHS = 'abcdefghijklmnopqrstuvwxyz0123456789';

function drawRipple(context: CanvasRenderingContext2D, ripple: Ripple, age: number) {
  const radius = 9 + age * 188;
  const width = 15 + age * 24;
  const extent = radius + width * 1.5;
  const firstColumn = Math.max(0, Math.floor((ripple.x - extent) / STEP));
  const firstRow = Math.max(0, Math.floor((ripple.y - extent) / STEP));
  const lastColumn = Math.ceil((ripple.x + extent) / STEP);
  const lastRow = Math.ceil((ripple.y + extent) / STEP);
  const fade = (1 - age) ** 1.15 * 0.26;
  for (let row = firstRow; row <= lastRow; row += 1) {
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const x = column * STEP;
      const y = row * STEP;
      const hash = Math.imul(column, 374761393) ^ Math.imul(row, 668265263);
      const distance = Math.hypot(x - ripple.x, y - ripple.y);
      const edge = (distance - radius) / width;
      const density = 0.4 + (hash & 255) / 425;
      const opacity = Math.exp(-(edge * edge)) * fade * density;
      if (opacity > 0.014) {
        context.globalAlpha = opacity;
        context.fillText(GLYPHS.charAt((hash >>> 8) % GLYPHS.length), x, y);
      }
    }
  }
}

export function connectLaunchpadRipple(canvas: HTMLCanvasElement): (() => void) | undefined {
  const surface = canvas.parentElement;
  const content = surface?.querySelector('[data-launchpad-axis]');
  const context = canvas.getContext('2d');
  if (!surface || !content || !context) {
    return undefined;
  }

  const ripples: Ripple[] = [];
  let frame: number | undefined;

  function clear() {
    context?.resetTransform();
    context?.clearRect(0, 0, canvas.width, canvas.height);
  }

  function draw(now: number) {
    frame = undefined;
    if (!context || !content) {
      return;
    }
    while (ripples[0] && now - ripples[0].startedAt >= LIFETIME) {
      ripples.shift();
    }
    clear();
    if (ripples.length === 0) {
      return;
    }

    const bounds = canvas.getBoundingClientRect();
    const excluded = content.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(bounds.width * scale);
    const height = Math.round(bounds.height * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.font = '7px monospace';
    context.textBaseline = 'middle';
    context.fillStyle = getComputedStyle(canvas).color;
    for (const ripple of ripples) {
      drawRipple(context, ripple, Math.max(0, now - ripple.startedAt) / LIFETIME);
    }
    context.clearRect(
      excluded.left - bounds.left - 12,
      excluded.top - bounds.top - 12,
      excluded.width + 24,
      excluded.height + 24,
    );
    frame = requestAnimationFrame(draw);
  }

  function onMove(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || event.target !== surface || document.hidden) {
      return;
    }
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const now = performance.now();
    const previous = ripples.at(-1);
    if (
      previous &&
      (now - previous.startedAt < 38 || Math.hypot(x - previous.x, y - previous.y) < 35)
    ) {
      return;
    }
    if (ripples.length >= MAX_RIPPLES) {
      ripples.shift();
    }
    ripples.push({ x, y, startedAt: now });
    frame ??= requestAnimationFrame(draw);
  }

  function stop() {
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
    ripples.length = 0;
    clear();
  }

  surface.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('visibilitychange', stop);
  return () => {
    surface.removeEventListener('pointermove', onMove);
    document.removeEventListener('visibilitychange', stop);
    stop();
  };
}
