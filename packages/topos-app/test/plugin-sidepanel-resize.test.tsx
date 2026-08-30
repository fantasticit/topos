import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { UiSidePanelState } from '@topos/ui-extension';
import { PluginTranscriptLayout } from '@/PluginTranscriptLayout.js';
import { appUiExtensions } from '@/ui-extensions.js';

const originalObserver = globalThis.ResizeObserver;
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
  cleanup();
  appUiExtensions.disposeOwner('fixture-layout');
  globalThis.ResizeObserver = originalObserver;
  notifyResize = undefined;
});

function show(available: boolean, open = false) {
  appUiExtensions.register('fixture-layout', 'transcript.aside', {
    id: 'fixture-layout:panel',
    region: 'sidepanel',
    mount(container, input) {
      const panel = (input as { panel: UiSidePanelState }).panel;
      panel.setAvailable(available);
      if (open) {
        panel.open();
      }
      const button = document.createElement('button');
      if (available) {
        container.append(button);
      }
      return () => button.remove();
    },
  });
  return render(
    <PluginTranscriptLayout input={{}}>
      <div />
    </PluginTranscriptLayout>,
  );
}

describe('插件侧栏尺寸与可用性', () => {
  it('贡献声明可用时为入口保留独立操作区', () => {
    const { container } = show(true);
    expect(
      container
        .querySelector('[data-view="transcript"]')
        ?.getAttribute('data-plugin-panel-available'),
    ).toBe('true');
  });
  it('贡献不可用时不保留入口空位', () => {
    const { container } = show(false);
    expect(container.querySelector('button')).toBeNull();
    expect(
      container
        .querySelector('[data-view="transcript"]')
        ?.getAttribute('data-plugin-panel-available'),
    ).toBe('false');
  });
  it('拖动分隔条调整宽度，方向键继续微调', () => {
    show(true, true);
    const separator = screen.getByRole('separator');
    expect(separator.getAttribute('aria-valuenow')).toBe('384');
    pointer(separator, 'pointerdown', 1000);
    pointer(separator, 'pointermove', 900);
    expect(separator.getAttribute('aria-valuenow')).toBe('484');
    fireEvent.keyDown(separator, { key: 'ArrowRight' });
    expect(separator.getAttribute('aria-valuenow')).toBe('460');
  });
  it('容器缩窄后自动收回到可用上限', () => {
    const { container } = show(true, true);
    Object.defineProperty(container.querySelector('[data-view="transcript"]'), 'clientWidth', {
      configurable: true,
      value: 700,
    });
    act(() => notifyResize?.());
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('372');
  });
});
function pointer(target: Element, type: string, clientX: number): void {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, { pointerId: { value: 1 }, clientX: { value: clientX } });
  fireEvent(target, event);
}
