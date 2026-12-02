import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ComposerPlus } from '@/features/conversation/ui/composer/ComposerPlus.js';

const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
afterEach(() => {
  cleanup();
  if (originalScroll === undefined) {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  } else {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
  }
});

it('从真实添加入口用方向键进入候选，滚动目标并回传所选引用', async () => {
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scroll,
  });
  const onSummon = vi.fn();
  render(
    <ComposerPlus
      summon={{
        experts: Array.from({ length: 12 }, (_, i) => ({
          kind: 'expert' as const,
          provider: 'fixture',
          id: `candidate-${i}`,
          lead: `candidate-${i}`,
          displayName: `候选 ${i}`,
          members: [],
        })),
        groups: [],
        summoned: null,
        onSummon,
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '添加' }));
  fireEvent.click(document.querySelector('[data-plus-item="summon-expert"]')!);
  const search = document.querySelector<HTMLInputElement>('[data-summon-search]')!;
  search.focus();
  fireEvent.keyDown(search, { key: 'ArrowUp' });
  const last = document.querySelector('[data-summon-id="candidate-11"]')!;
  expect(document.activeElement).toBe(last);
  expect(scroll.mock.instances.at(-1)).toBe(last);
  fireEvent.keyDown(last, { key: 'ArrowUp' });
  const previous = document.querySelector('[data-summon-id="candidate-10"]')!;
  expect(document.activeElement).toBe(previous);
  expect(scroll.mock.instances.at(-1)).toBe(previous);
  fireEvent.keyDown(previous, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(last);
  fireEvent.click(last);
  expect(onSummon).toHaveBeenCalledOnce();
  expect(onSummon).toHaveBeenCalledWith({
    provider: 'fixture',
    id: 'candidate-11',
  });
});
