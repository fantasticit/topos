import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { usePointerModality } from '@/shared/lib/use-pointer-modality.js';

afterEach(() => {
  cleanup();
});

function PointerObserver() {
  usePointerModality();
  return null;
}

function dispatchPointer(type: 'mouse' | 'touch', eventName: 'pointerdown' | 'pointermove'): void {
  const event = new Event(eventName, { bubbles: true });
  Object.defineProperty(event, 'pointerType', { value: type });
  window.dispatchEvent(event);
}

it('按最后一次实际指针输入在鼠标与触控模式之间切换', () => {
  render(<PointerObserver />);

  dispatchPointer('touch', 'pointerdown');
  expect(document.documentElement.getAttribute('data-input-pointer')).toBe('coarse');

  dispatchPointer('mouse', 'pointermove');
  expect(document.documentElement.getAttribute('data-input-pointer')).toBe('fine');
});

it('没有删除控件的页面也会记住用于导航的触控输入', () => {
  render(<App />);

  dispatchPointer('touch', 'pointerdown');

  expect(document.documentElement.getAttribute('data-input-pointer')).toBe('coarse');
});
