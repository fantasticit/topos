/**
 * 会话页里本插件的三块界面（design §23.15）：「Agent 运行」分区第一份答复之前不上报（平台画载入中），
 * 之后报有无内容与未完成数；详情一律经平台打开本插件自己的面板；面板读回参数、标题交给平台；轮次脚注
 * 按实时卡实例取任务，点开落在这一轮的用量页。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { RunsSection } from '@/surface/entries/runs.js';
import { TaskDetailsPanel } from '@/surface/entries/details.js';
import { TurnFooters } from '@/surface/entries/turn.js';
import { fakeClient } from '@test/surface/support/fake-client.js';

afterEach(cleanup);

const profile = { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true };
const task = {
  id: 't1',
  sessionId: 'child',
  ownerSessionId: 's1',
  task: '检查',
  status: 'running',
  revision: 1,
  profile,
  directory: { project: '/repo', cwd: '/repo' },
  queue: [],
  turns: [
    {
      id: 'i1',
      text: '检查',
      at: 1,
      status: 'running',
      usage: {
        inputTokens: 1200,
        outputTokens: 30,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 0,
      },
    },
  ],
};

function client(
  extra: Record<string, (params: Readonly<Record<string, unknown>>) => unknown> = {},
) {
  return fakeClient({
    platform: {
      'conversation.current': () => ({ sessionId: 's1', pulse: 1 }),
      'workspace.current': () => ({ workspace: { id: 'w1', name: 'w1' } }),
      'surface.openPanel': () => ({ accepted: true }),
      ...extra,
    },
    controls: {
      'external-agent.binding': () => null,
      'external-agent.tasks': () => [task],
      'external-agent.inspect': () => task,
      'external-agent.monitor': () => ({
        epoch: 'e',
        version: 1,
        reset: true,
        total: 1,
        items: [
          {
            id: 't1',
            workspaceId: 'w1',
            ownerSessionId: 's1',
            title: '检查',
            profile,
            status: 'running',
            revision: 1,
            updatedAt: 1,
            queued: 0,
            needsAttention: false,
          },
        ],
      }),
      'external-agent.list': () => ({ profiles: [profile], checks: [] }),
    },
  });
}

describe('「Agent 运行」分区', () => {
  it('答复到达后报有内容与未完成数；查看详情经平台打开本插件的面板', async () => {
    const fake = client();
    render(<RunsSection client={fake.client} root={document.createElement('div')} />);
    await waitFor(() =>
      expect(fake.client.report).toHaveBeenCalledWith(
        expect.objectContaining({ active: true, count: 1 }),
      ),
    );
    await userEvent.click(await screen.findByRole('button', { name: /查看 Codex 执行详情/u }));
    expect(fake.client.call).toHaveBeenCalledWith('surface.openPanel', {
      surface: 'task-details',
      input: { sessionId: 's1', taskId: 't1', tab: 'context' },
    });
  });
});

describe('详情面板', () => {
  it('读回打开它时交的参数，标题交给平台', async () => {
    const fake = client({
      'surface.panel': () => ({ input: { sessionId: 's1', taskId: 't1', tab: 'usage' } }),
    });
    render(<TaskDetailsPanel client={fake.client} />);
    await waitFor(() =>
      expect(fake.client.report).toHaveBeenCalledWith({ label: expect.stringContaining('Codex') }),
    );
    expect(fake.client.callControl).toHaveBeenCalledWith('external-agent.inspect', {
      workspaceId: 'w1',
      sessionId: 's1',
      taskId: 't1',
    });
  });

  it('面板没收到参数时说清楚，不画空白', async () => {
    const fake = client({ 'surface.panel': () => ({ input: {} }) });
    render(<TaskDetailsPanel client={fake.client} />);
    await waitFor(() => expect(document.querySelector('.ant-alert')).not.toBeNull());
  });
});

describe('轮次脚注', () => {
  it('按实例取任务画用量读数，点开落在这一轮的用量页', async () => {
    const fake = client();
    render(<TurnFooters client={fake.client} root={document.createElement('div')} />);
    await waitFor(() => expect(fake.client.onInstances).toHaveBeenCalled());
    fake.pushInstances([
      { key: 'turn:i1', payload: { sessionId: 's1', taskId: 't1', instructionId: 'i1' } },
    ]);
    await userEvent.click(await screen.findByRole('button', { name: '查看本轮 Token 用量' }));
    expect(fake.client.call).toHaveBeenCalledWith('surface.openPanel', {
      surface: 'task-details',
      input: { sessionId: 's1', taskId: 't1', instructionId: 'i1', tab: 'usage' },
    });
  });
});
