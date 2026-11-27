import { describe, expect, it, vi } from 'vitest';

import { openSessionLog, parseUnattendedPreapproval, type SessionEvent } from '@topos/core';

import type { ToposHost } from '@/host.js';
import { createPluginAgentAccess } from '@/plugin-agent-access.js';
import { USER_STOP_REASON } from '@/session-table.js';

import { openWorkspace, withHost } from './support.js';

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
      inputId: 'fixture:unattended-session',
    });

    expect(submit).toHaveBeenCalledWith(
      'scheduled-session',
      '汇总进展。',
      'workspace-write',
      'daily-model',
      preapproval,
      'fixture:unattended-session',
      undefined,
      undefined,
      true,
    );
  });

  it('会话、待处理请求、取消与订阅全部委托给宿主现有端口', async () => {
    const unsubscribe = vi.fn();
    const listener = vi.fn();
    const host = {
      sessions: {
        get: vi.fn(() => ({ sessionId: 's1', workspaceId: 'w1', phase: 'idle' })),
        hasBacklog: vi.fn(() => true),
      },
      createSession: vi.fn(async () => undefined),
      submit: vi.fn(),
      requests: {
        list: vi.fn(() => [{ id: 'request-1' }]),
        get: vi.fn(() => ({ id: 'request-1' })),
        dropSession: vi.fn(),
      },
      answerRequest: vi.fn(() => true),
      abortCurrentRun: vi.fn(),
      onEnvelope: vi.fn(() => unsubscribe),
    } as unknown as ToposHost;
    const access = createPluginAgentAccess(host);

    expect(access.session('s1')).toMatchObject({ sessionId: 's1', hasPendingInput: true });
    await access.createSession('s2', 'w1');
    expect(access.listPending('s1')).toEqual([{ id: 'request-1' }]);
    expect(access.pending('request-1')).toEqual({ id: 'request-1' });
    expect(access.answer('s1', 'request-1', { type: 'input', outcome: 'answered' })).toBe(true);
    access.cancel('s1');
    const stop = access.subscribe(listener);
    stop();

    expect(host.createSession).toHaveBeenCalledWith('s2', 'w1');
    expect(host.abortCurrentRun).toHaveBeenCalledWith('s1', USER_STOP_REASON);
    expect(host.requests.dropSession).toHaveBeenCalledWith('s1');
    expect(host.onEnvelope).toHaveBeenCalledWith(listener);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('从真实会话日志投影插件发起的输入结果', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('result', 'w1');
      const access = createPluginAgentAccess(host);
      await access.selectSummon('w1', 'result', {
        provider: 'expert-package',
        id: 'engineering-workflow-skills',
      });
      const workspace = await host.workspaceOf('w1');
      await openSessionLog({ store: workspace.events, sessionId: 'result' }).append([
        { type: 'user.message', inputId: 'plugin-input', text: '执行任务' },
        { type: 'assistant.message', text: '已经完成' },
        { type: 'run.settled', status: 'ok' },
      ] as unknown as readonly SessionEvent[]);

      await expect(access.readInputOutcome('w1', 'result', 'plugin-input')).resolves.toEqual({
        seen: true,
        settled: true,
        status: 'ok',
        text: '已经完成',
        attachments: [],
      });
    });
  });
});
