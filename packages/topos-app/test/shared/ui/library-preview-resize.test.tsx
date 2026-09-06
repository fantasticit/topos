import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useLibraryPreviewResize } from '@/features/library/ui/library-preview-resize.js';

const REAL_RESIZE_OBSERVER = globalThis.ResizeObserver;
let notifyResize: (() => void) | undefined;

beforeEach(() => {
  class Observer {
    constructor(callback: ResizeObserverCallback) {
      notifyResize = () => callback([], this as unknown as ResizeObserver);
    }
    observe(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
});

afterEach(() => {
  globalThis.ResizeObserver = REAL_RESIZE_OBSERVER;
  notifyResize = undefined;
});

describe('资料库预览宽度调整', () => {
  it('内容区缩窄后自动将预览宽度收回新的可用上限', () => {
    render(<Fixture />);
    const content = screen.getByTestId('content');
    Object.defineProperty(content, 'clientWidth', { configurable: true, value: 700 });

    act(() => notifyResize?.());

    expect(content.style.getPropertyValue('--library-preview-width')).toBe('372px');
  });
});

function Fixture() {
  const resize = useLibraryPreviewResize();
  return (
    <div ref={resize.contentRef} data-testid="content" style={resize.style}>
      {resize.handle}
    </div>
  );
}
