import { expect, it } from 'vitest';
import { replayEvents } from '@/session/replay';
import type { SessionEvent } from '@/session/types';

it('从会话审批摘要恢复拒绝终态与结果原因，不依赖中央原始审计', () => {
  const reason = 'denied-call-47';
  const events: SessionEvent[] = [
    {
      type: 'approval.resolved',
      approvalId: 'a1',
      auditId: 'audit1',
      decision: 'rejected',
      source: 'deny-rule',
    },
    {
      type: 'approval.resolved',
      approvalId: 'a2',
      auditId: 'audit2',
      decision: 'allowed-once',
      source: 'allow-rule',
    },
    {
      type: 'tool.result',
      callId: 'c1',
      name: 'PowerShell',
      isError: true,
      output: reason,
      approvalId: 'a1',
      code: 'invalid-input',
    },
    {
      type: 'tool.result',
      callId: 'c2',
      name: 'PowerShell',
      isError: false,
      output: 'ok',
      approvalId: 'a2',
    },
  ];
  const replay = replayEvents(events.map((value, index) => ({ seq: index + 1, value })));
  expect(replay.filter((event) => event.type === 'tool.finished')).toEqual([
    expect.objectContaining({
      callId: 'c1',
      status: 'rejected',
      error: { code: 'invalid-input', message: reason, retryable: false },
    }),
    expect.objectContaining({ callId: 'c2', status: 'ok' }),
  ]);
});
