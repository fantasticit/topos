import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ComposerBeam } from '@/features/conversation/ui/composer/ComposerBeam.js';

function finishFade(container: HTMLElement) {
  const target = container.querySelector('[data-beam]')!;
  const event = createEvent.animationEnd(target);
  Object.defineProperty(event, 'animationName', { value: 'beam-fade-out-test' });
  fireEvent(target, event);
}

function beam(container: HTMLElement) {
  return container.querySelector('[data-beam]');
}

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.motion;
  delete document.documentElement.dataset.theme;
});

describe('输入框装饰生命周期', () => {
  it('焦点进入激活，内部移动不停止，离开后结束；忙态独立激活', async () => {
    const view = render(
      <ComposerBeam busy={false}>
        <input aria-label="draft" />
        <button type="button">action</button>
      </ComposerBeam>,
    );
    const input = screen.getByRole('textbox');
    const button = screen.getByRole('button');
    expect(beam(view.container)?.hasAttribute('data-active')).toBe(false);
    fireEvent.focus(input);
    expect(beam(view.container)?.hasAttribute('data-active')).toBe(true);
    fireEvent.blur(input, { relatedTarget: button });
    expect(beam(view.container)?.hasAttribute('data-active')).toBe(true);
    fireEvent.blur(button, { relatedTarget: null });
    expect(beam(view.container)?.hasAttribute('data-active')).toBe(false);
    finishFade(view.container);
    view.rerender(
      <ComposerBeam busy>
        <input aria-label="draft" />
      </ComposerBeam>,
    );
    await waitFor(() => expect(beam(view.container)?.hasAttribute('data-active')).toBe(true));
  });

  it('动态降低和主题切换保留编辑器与未受控草稿，恢复后继续工作', async () => {
    const view = render(
      <ComposerBeam busy>
        <input aria-label="draft" />
      </ComposerBeam>,
    );
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '保留草稿' } });
    await act(async () => {
      document.documentElement.dataset.motion = 'reduce';
      document.documentElement.dataset.theme = 'dark';
    });
    expect(beam(view.container)?.getAttribute('data-still')).toBe('true');
    expect(beam(view.container)?.hasAttribute('data-active')).toBe(false);
    expect(screen.getByRole('textbox')).toBe(input);
    expect(input.value).toBe('保留草稿');
    finishFade(view.container);
    await act(async () => {
      document.documentElement.dataset.motion = 'system';
    });
    await waitFor(() => expect(beam(view.container)?.hasAttribute('data-active')).toBe(true));
  });

  it('锁定输入区时忙态和焦点均不能激活动画', () => {
    const view = render(
      <ComposerBeam busy disabled>
        <input aria-label="draft" />
      </ComposerBeam>,
    );
    fireEvent.focus(screen.getByRole('textbox'));
    expect(beam(view.container)?.hasAttribute('data-active')).toBe(false);
    expect(beam(view.container)?.getAttribute('data-still')).toBe('true');
  });
});
