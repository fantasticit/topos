/**
 * 任务行的**状态标记**。
 *
 * `UiSession.phase` 一直在状态里（idle / running / queued / needs-input / error），
 * 而侧栏只把它写成一个 `data-phase` 属性——**屏幕上一个字都没有**。于是
 * "哪个任务在等我回答"、"哪个跑挂了"只能靠逐个点进去看。
 *
 * 断言落在**结构**上（标记在不在、说的是哪一档），不看颜色与图形——
 * `topos/no-presentation-assertion` 机检着这条，而颜色本来就该能改。
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { type UiSession } from '@/features/conversation/model/session.js';
import { SessionStatus } from '@/features/conversation/ui/SessionStatus.js';

afterEach(cleanup);

function session(phase: UiSession['phase']): UiSession {
  return { sessionId: 's1', workspaceId: 'w1', phase, pendingRequests: [] };
}

describe('任务行的状态标记', () => {
  it('闲着的任务不加噪点——一屏全是标记等于没有标记', () => {
    render(<SessionStatus session={session('idle')} />);

    expect(screen.queryByTestId('session-status')).toBeNull();
  });

  it('要人回答、跑挂了、排队中、跑着的各有各的标记', () => {
    for (const phase of ['needs-input', 'error', 'queued', 'running'] as const) {
      cleanup();
      render(<SessionStatus session={session(phase)} />);

      const badge = screen.getByTestId('session-status');
      // 标记要说得出是哪一档：只画一个点，用户仍然得挨个点进去看。
      expect(badge.getAttribute('data-status')).toBe(phase);
      expect(badge.getAttribute('aria-label')).toBeTruthy();
    }
  });
});
