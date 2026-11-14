interface Ripple {
  readonly x: number;
  readonly y: number;
  readonly startedAt: number;
}

const LIFETIME = 920;
const MAX_RIPPLES = 6;
const STEP = 8;
const GLYPHS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const TEXT_SELECTOR = '[data-launchpad-greeting], [data-launchpad-description]';
const CONTROL_SELECTOR = '[data-composer-dock], [data-submit-error]';
const EXCLUSION_PADDING = 6;

function protectedRects(content: Element): DOMRect[] {
  const range = document.createRange();
  const text = Array.from(content.querySelectorAll(TEXT_SELECTOR)).flatMap((element) => {
    range.selectNodeContents(element);
    return Array.from(range.getClientRects());
  });
  return text.concat(
    Array.from(content.querySelectorAll(CONTROL_SELECTOR), (element) =>
      element.getBoundingClientRect(),
    ),
  );
}

function coversPoint(rect: DOMRect, x: number, y: number): boolean {
  return (
    x >= rect.left - EXCLUSION_PADDING &&
    x <= rect.right + EXCLUSION_PADDING &&
    y >= rect.top - EXCLUSION_PADDING &&
    y <= rect.bottom + EXCLUSION_PADDING
  );
}

function drawRipple(context: CanvasRenderingContext2D, ripple: Ripple, age: number) {
  const radius = 9 + age * 188;
  const width = 12 + age * 17;
  const extent = radius + width * 1.5;
  const firstColumn = Math.max(0, Math.floor((ripple.x - extent) / STEP));
  const firstRow = Math.max(0, Math.floor((ripple.y - extent) / STEP));
  const lastColumn = Math.ceil((ripple.x + extent) / STEP);
  const lastRow = Math.ceil((ripple.y + extent) / STEP);
  const fade = (1 - age) ** 1.05 * 0.32;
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
    for (const rect of protectedRects(content)) {
      context.clearRect(
        rect.left - bounds.left - EXCLUSION_PADDING,
        rect.top - bounds.top - EXCLUSION_PADDING,
        rect.width + EXCLUSION_PADDING * 2,
        rect.height + EXCLUSION_PADDING * 2,
      );
    }
    frame = requestAnimationFrame(draw);
  }

  function onMove(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || document.hidden || !content) {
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
    if (protectedRects(content).some((rect) => coversPoint(rect, event.clientX, event.clientY))) {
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
