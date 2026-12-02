// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createBackgroundVisibilityPreview } from '@/shared/theme/background-visibility-preview.js';
afterEach(() => vi.unstubAllGlobals());
it('连续拖动合并为一次帧更新，清理时撤销尚未提交的预览', () => {
  let frame: FrameRequestCallback | undefined;
  const schedule = vi.fn((callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('requestAnimationFrame', schedule);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const root = document.createElement('div');
  const layer = document.createElement('div');
  layer.dataset.backgroundPreviewLayer = 'true';
  root.append(layer);
  const changed = vi.fn();
  const write = vi.spyOn(layer.style, 'setProperty');
  const broadcast = vi.spyOn(root.style, 'setProperty');
  const preview = createBackgroundVisibilityPreview(root, changed);
  for (let value = 10; value <= 70; value++) {
    preview.update(value);
  }
  expect(schedule).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
  frame?.(0);
  expect(write).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledWith(70);
  preview.clear();
  expect(layer.style.length).toBe(0);
  expect(broadcast).not.toHaveBeenCalled();
});
