/**
 * **对话页上几处派生，输入没变就不重算。**
 *
 * 活动面板与对话内搜索都挂在对话页上，随根组件每帧重渲。它们各自对全部行做一遍派生；
 * 输入没变（别的会话来帧）时这些都是白做。判据数的是派生函数被调了几次。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const counts = vi.hoisted(() => ({ dock: 0 }));

vi.mock('@/features/conversation/model/activity/active-dock.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/conversation/model/activity/active-dock.js')>();
  return {
    ...actual,
    activeDockViewOf: (...args: Parameters<typeof actual.activeDockViewOf>) => {
      counts.dock += 1;
      return actual.activeDockViewOf(...args);
    },
  };
});

const { ActiveDock } = await import('@/features/conversation/ui/activity/ActiveDock.js');
const { ConversationSearch } =
  await import('@/features/conversation/ui/transcript/ConversationSearch.js');

afterEach(() => {
  cleanup();
  counts.dock = 0;
});

/** 子元素在父组件的渲染里现造——与真实调用点一样。 */
function underRerenderingParent(child: () => ReactNode): () => void {
  let bump = (): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    bump = () => setTick((value) => value + 1);
    return <div data-tick={tick}>{child()}</div>;
  }
  render(<Parent />);
  return () => act(() => bump());
}

const ROWS: readonly GuiRow[] = [
  { id: 'u', kind: 'text', role: 'user', frozen: true, seq: 1, text: '开工' },
  { id: 'k', kind: 'tool', frozen: false, seq: 2, name: 'Read', status: 'running' },
];

it('活动面板：行没变时不重算', () => {
  const bump = underRerenderingParent(() => <ActiveDock rows={ROWS} />);
  counts.dock = 0;
  bump();
  bump();
  expect(counts.dock).toBe(0);
});

it('对话内搜索：关键词与行都没变时不重扫', async () => {
  const { fireEvent, screen } = await import('@testing-library/react');
  const bump = underRerenderingParent(() => (
    <ConversationSearch rows={ROWS} onClose={() => undefined} />
  ));
  fireEvent.change(screen.getByLabelText('搜索当前对话'), { target: { value: '开工' } });
  const lower = vi.spyOn(String.prototype, 'toLocaleLowerCase');
  bump();
  bump();
  expect(lower).not.toHaveBeenCalled();
  lower.mockRestore();
});
