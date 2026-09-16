import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalContext } from '@/features/external-agent/ui/ExternalContext.js';
import { currentTurn } from '@/features/external-agent/model/task-view.js';
import { contextWarning } from '@/features/external-agent/model/context-warning.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';

afterEach(cleanup);
const task = {
  id: 'task',
  ownerSessionId: 'owner',
  status: 'failed',
  profile: { name: 'Codex' },
  queue: [],
  revision: 1,
  deliveryBlocked: true,
  lastInstruction: { id: 'one', text: 'one', at: 1 },
  turns: [
    { id: 'old', text: 'old', at: 0, status: 'completed', delivery: { status: 'completed' } },
  ],
} as unknown as ExternalTaskView;
it('新轮缺记录时不借用旧成功记录，确认只能用于当前不确定轮次', async () => {
  expect(currentTurn(task)).toBeUndefined();
  const resumePending = vi.fn(async () => {});
  const port = {
    list: async () => ({ profiles: [], checks: [] }),
    resumePending,
  } as unknown as ExternalAgentPort;
  const props = { port, task, sessionId: 'owner', refresh: async () => {}, onInput: () => {} };
  const view = render(<ExternalContext {...props} />);
  fireEvent.click(screen.getByRole('checkbox'));
  view.rerender(
    <ExternalContext
      {...props}
      task={{ ...task, lastInstruction: { id: 'two', text: 'two', at: 2 } }}
    />,
  );
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '继续排队指令' }));
  expect(resumePending).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '继续排队指令' }));
  await waitFor(() => expect(resumePending).toHaveBeenCalledWith('owner', 'task', 'two'));
});
it('提醒阈值实际改变判据，最近输入仅得到近似提醒', () => {
  const measure = {
    value: 75,
    source: 'provider' as const,
    precision: 'reported' as const,
    at: 1,
    generation: 1,
    instructionId: 'one',
  };
  const observation = {
    version: 1,
    generation: 1,
    instructionId: 'one',
    phase: 'running',
    health: 'connected' as const,
    lastActivityAt: 1,
    latestInput: measure,
    capacity: { ...measure, value: 100 },
  };
  const policy = { enabled: true, warnRatio: 0.7, rotateRatio: 0.8, maxTurns: 12 };
  expect(contextWarning(observation, policy)).toBe('estimate');
  expect(contextWarning(observation, { ...policy, warnRatio: 0.78 })).toBeUndefined();
  expect(contextWarning({ ...observation, contextUsed: measure }, policy)).toBe('context');
});
