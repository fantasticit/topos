/* eslint-env browser */

// 等待真实有限动画完成；不使用固定时间等待，也不暂停或快进产品动效。
export async function settleR38Animations(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document
      .getAnimations()
      .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime));
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
  });
}

// 在浏览器中解析实际计算颜色，按透明度逐层合成后测 WCAG 对比度，不固定主题色值。
export function readR38VisualState(surface) {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = (value) => {
    if (!CSS.supports('color', value)) {
      throw new Error(`无法解析计算颜色：${value}`);
    }
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (front, back) => {
    const alpha = front[3] + back[3] * (1 - front[3]);
    if (!alpha) {
      return [0, 0, 0, 0];
    }
    return [
      ...front
        .slice(0, 3)
        .map(
          (channel, index) => (channel * front[3] + back[index] * back[3] * (1 - front[3])) / alpha,
        ),
      alpha,
    ];
  };
  const backgroundOf = (node) => {
    const layers = [];
    for (let current = node; current; current = current.parentElement) {
      layers.unshift(rgba(getComputedStyle(current).backgroundColor));
    }
    return layers.reduce((back, front) => over(front, back), [255, 255, 255, 1]);
  };
  const luminance = (color) =>
    color.slice(0, 3).reduce((total, channel, index) => {
      const s = channel / 255;
      const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      return total + linear * [0.2126, 0.7152, 0.0722][index];
    }, 0);
  const headings = [...surface.querySelectorAll('h2')].map((heading) => {
    const background = backgroundOf(heading);
    const foreground = over(rgba(getComputedStyle(heading).color), background);
    const a = luminance(foreground);
    const b = luminance(background);
    return { contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
  });
  const buttons = [...surface.querySelectorAll('button[data-memory-action]')].map((button) => ({
    action: button.dataset.memoryAction,
    insertedSpace: /[\u3400-\u9fff]\s+[\u3400-\u9fff]/u.test(button.textContent),
  }));
  const dialog = surface.querySelector('dialog[open]');
  let backdrop = null;
  if (dialog) {
    const style = getComputedStyle(dialog, '::backdrop');
    const mask = rgba(style.backgroundColor);
    const before = backgroundOf(surface);
    backdrop = {
      alpha: mask[3],
      darkens: luminance(over(mask, before)) < luminance(before),
      animationName: style.animationName,
      transitionDurations: style.transitionDuration
        .split(',')
        .map((value) => Number.parseFloat(value)),
    };
  }
  return {
    scheme: document.documentElement.dataset.scheme,
    committed: document.documentElement.dataset.themeCommitted,
    surfaceAlpha: rgba(getComputedStyle(surface).backgroundColor)[3],
    headings,
    buttons,
    backdrop,
  };
}
