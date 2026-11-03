// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { feed, renderBoard } from './support.js';

afterEach(cleanup);

function card(status: string) {
  const name = status === 'running' ? '运行中成员' : '结束成员';
  return feed(
    {
      type: 'member.started',
      member: name,
      workItemId: `w-${status}`,
      expert: 'researcher',
      task: '核对资料',
    },
    ...(status === 'running'
      ? []
      : [{ type: 'member.status', member: name, workItemId: `w-${status}`, status }]),
  );
}

describe('运行中描边', () => {
  it('仅在运行中出现，结束后从卡上移除', () => {
    const running = renderBoard(card('running'));
    expect(running.container.querySelector('[data-member-flow]')).not.toBeNull();
    running.unmount();
    const ended = renderBoard(card('completed'));
    expect(ended.container.querySelector('[data-member-flow]')).toBeNull();
  });

  it('读屏忽略描边，实边与亮头沿同一条矩形路径', () => {
    const { container } = renderBoard(card('running'));
    const flow = container.querySelector('[data-member-flow]');
    expect(flow?.getAttribute('aria-hidden')).toBe('true');
    expect(flow?.querySelectorAll('svg').length).toBe(2);
    expect(flow?.querySelectorAll('rect').length).toBe(3);
  });
});
