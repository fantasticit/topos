function visibilityLayer(root: HTMLElement) {
  const existing = root.querySelector<HTMLElement>('[data-background-preview-layer]');
  if (existing) {
    return { element: existing, dispose: () => {} };
  }
  // 旧图片皮肤只有根伪元素：临时遮罩承载变量，根节点只在开始/结束切换一次标记。
  const element = root.ownerDocument.createElement('div');
  element.setAttribute('aria-hidden', 'true');
  element.dataset.backgroundPreviewLayer = 'temporary';
  Object.assign(element.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '0',
    pointerEvents: 'none',
    background: 'var(--wallpaper-veil-color)',
    opacity: 'calc(1 - var(--background-preview-visibility))',
    willChange: 'opacity',
  });
  root.ownerDocument.body.append(element);
  root.dataset.backgroundPreview = 'on';
  return {
    element,
    dispose: () => {
      element.remove();
      delete root.dataset.backgroundPreview;
    },
  };
}
/** 只在背景合成层写变量，避免根 style 订阅把每一帧广播成主题更新。 */
export function createBackgroundVisibilityPreview(
  root: HTMLElement,
  onFrame?: (value: number) => void,
) {
  let frame: number | undefined;
  let latest = 0;
  let layer: ReturnType<typeof visibilityLayer> | undefined;
  const clear = () => {
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
    }
    frame = undefined;
    layer?.element.style.removeProperty('--background-preview-visibility');
    layer?.dispose();
    layer = undefined;
  };
  return {
    update(value: number) {
      latest = Math.max(0, Math.min(100, value));
      if (frame !== undefined) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = undefined;
        layer ??= visibilityLayer(root);
        layer.element.style.setProperty('--background-preview-visibility', String(latest / 100));
        onFrame?.(latest);
      });
    },
    clear,
  };
}
