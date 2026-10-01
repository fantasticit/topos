import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReplay } from '@topos/core/observability';
import { TrajectoryPane } from '@/surface/ui/TrajectoryPane.js';

const replay: SessionReplay = {
  events: 4,
  runs: [
    {
      runId: 'run-1',
      status: 'ok',
      turns: 1,
      steps: 1,
      durationMs: 820,
      warnings: [],
      entries: [
        { kind: 'user', seq: 1, text: '检查项目', attachments: 0 },
        {
          kind: 'assistant',
          seq: 2,
          text: '开始检查',
          toolCalls: [
            {
              callId: 'call-1',
              name: 'read',
              seq: 2,
              input: { path: 'README.md' },
              outcome: 'error',
              code: 'file-not-read',
              outputChars: 18,
              resultSeq: 3,
            },
          ],
        },
      ],
    },
  ],
};

afterEach(cleanup);

describe('轨迹工作面', () => {
  it('未激活时不读取，激活后才拉取回放并画出三条泳道', async () => {
    const load = vi.fn(async () => replay);
    const view = render(
      <TrajectoryPane active={false} sessionId="session-1" pulse={1} load={load} />,
    );

    expect(load).not.toHaveBeenCalled();
    view.rerender(<TrajectoryPane active sessionId="session-1" pulse={1} load={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));

    expect(document.querySelectorAll('[data-trajectory-lane]')).toHaveLength(3);
  });

  it('选择工具记录后展示已有参数和结果摘要，未知耗时明确标为未记录', async () => {
    render(<TrajectoryPane active sessionId="session-1" pulse={1} load={async () => replay} />);
    await screen.findByRole('button', { name: /read/ });

    fireEvent.click(screen.getByRole('button', { name: /read/ }));

    expect(document.querySelector('[data-trajectory-detail]')).not.toBeNull();
    expect(document.querySelector('[data-detail-duration]')?.getAttribute('data-known')).toBe(
      'false',
    );
    expect(screen.getByRole('tab', { name: '参数' })).not.toBeNull();
    expect(screen.getByRole('tab', { name: '结果' })).not.toBeNull();
  });

  it('搜索无结果时保留搜索框并提供清除动作', async () => {
    render(<TrajectoryPane active sessionId="session-1" pulse={1} load={async () => replay} />);
    await screen.findByRole('button', { name: /read/ });
    const search = await screen.findByRole('searchbox');

    fireEvent.change(search, { target: { value: '不存在的内容' } });

    expect(screen.getByRole('button', { name: '清除搜索' })).not.toBeNull();
    expect(screen.getByRole('searchbox')).not.toBeNull();
  });

  it('长会话只渲染可见账本行并限制时间线标记数量', async () => {
    const entries = Array.from({ length: 1_000 }, (_, index) => ({
      kind: 'user' as const,
      seq: index + 1,
      at: index * 100,
      text: `记录 ${String(index + 1)}`,
      attachments: 0,
    }));
    const longReplay: SessionReplay = {
      events: entries.length,
      runs: [{ runId: 'long-run', status: 'ok', turns: 1, warnings: [], entries }],
    };

    render(<TrajectoryPane active sessionId="session-1" pulse={1} load={async () => longReplay} />);
    await screen.findByRole('button', { name: '用户输入：记录 1' });

    expect(
      document.querySelectorAll('[data-trajectory-ledger] button[data-lane]').length,
    ).toBeLessThan(50);
    expect(
      document.querySelectorAll('[data-trajectory-lane] [data-lane]').length,
    ).toBeLessThanOrEqual(180);
  });

  it('可在顺序与已记录时间两种排列方式间切换', async () => {
    render(<TrajectoryPane active sessionId="session-1" pulse={1} load={async () => replay} />);
    await screen.findByRole('button', { name: /read/ });

    fireEvent.click(screen.getByRole('button', { name: '时长' }));

    expect(screen.getByRole('button', { name: '时长' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-timeline-mode]')?.getAttribute('data-timeline-mode')).toBe(
      'duration',
    );
  });

  it('调用尚无结果事实时不展示结果页签', async () => {
    const runningReplay: SessionReplay = {
      events: 2,
      runs: [
        {
          runId: 'running',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'assistant',
              seq: 1,
              toolCalls: [{ callId: 'pending', name: '等待中的调用', seq: 1, input: {} }],
            },
          ],
        },
      ],
    };
    render(
      <TrajectoryPane active sessionId="session-1" pulse={1} load={async () => runningReplay} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: /等待中的调用/ }));

    expect(screen.queryByRole('tab', { name: '结果' })).toBeNull();
  });

  it('读取失败后重新加载会发起新请求并恢复内容', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(replay);
    render(<TrajectoryPane active sessionId="session-1" pulse={1} load={load} />);
    fireEvent.click(await screen.findByRole('button', { name: '重新加载' }));

    await screen.findByRole('button', { name: /read/ });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
