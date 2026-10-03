import type { ExternalTask, TaskAuthorization } from '@topos/plugin-external-agent';
import { describe, expect, it, vi } from 'vitest';

import { handoffAuthorizer } from '@/external-handoff-approval.js';
import type { ToposHost } from '@/host.js';

const task = {
  id: 'external-1',
  ownerSessionId: 'owner',
  task: '检查这次改动。',
  profile: {
    id: 'codex',
    name: 'Codex',
    provider: 'codex',
    command: 'codex',
    enabled: true,
  },
  directory: { project: '/workspace', cwd: '/workspace', isolated: false },
} as ExternalTask;

describe('外部任务交接授权', () => {
  it('在任务所属会话发布授权请求，并只接受明确授权', async () => {
    const emitFrame = vi.fn();
    const emitStatus = vi.fn();
    const parkInput = vi.fn(async () => ({
      type: 'input' as const,
      outcome: 'answered' as const,
      choiceId: 'authorize-task',
    }));
    const host = {
      requests: { parkInput },
      emitFrame,
      emitStatus,
    } as unknown as ToposHost;
    const authorization = { task, fingerprint: 'frozen-task' } as TaskAuthorization;

    await expect(handoffAuthorizer(host)(authorization)).resolves.toBe(true);

    expect(parkInput).toHaveBeenCalledWith(
      'owner',
      expect.any(String),
      expect.objectContaining({ type: 'input', prompt: expect.stringContaining('frozen-task') }),
    );
    expect(emitFrame).toHaveBeenCalledWith('owner', expect.objectContaining({ kind: 'request' }));
    expect(emitStatus).toHaveBeenCalledWith('owner', 'needs-input');
  });
});
