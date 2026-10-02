import { describe, expect, it, vi } from 'vitest';

import { parseUnattendedPreapproval } from '@topos/core';

import type { ToposHost } from '@/host.js';
import { createPluginAgentAccess } from '@/plugin-agent-access.js';

describe('通用插件 agent 端口', () => {
  it('提交时把无人值守预授权与输入标识原样交给宿主', async () => {
    const submit = vi.fn(async () => ({ accepted: true }));
    const host = {
      sessions: { get: vi.fn(() => undefined) },
      submit,
    } as unknown as ToposHost;
    const preapproval = parseUnattendedPreapproval({
      approvedMode: 'workspace-write',
      allowedViolations: [],
    });

    await createPluginAgentAccess(host).submit({
      sessionId: 'scheduled-session',
      text: '汇总进展。',
      sandboxMode: 'workspace-write',
      modelProfileId: 'daily-model',
      preapproval,
      inputId: 'automation:scheduled-session',
    });

    expect(submit).toHaveBeenCalledWith(
      'scheduled-session',
      '汇总进展。',
      'workspace-write',
      'daily-model',
      preapproval,
      'automation:scheduled-session',
    );
  });
});
