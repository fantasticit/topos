import { describe, expect, it, vi } from 'vitest';
import type { TransportRequest } from '@topos/core';
import { dispatchControl } from '@/control.js';
import { readSessionLog } from '@/session-logs.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';
import { openWorkspace, provisionModel } from '@test/support.js';

describe('偏好从真实控制面到运行', () => {
  it('默认进入模型及日志，内置禁用进入实际工具表，继续任务保持快照', async () => {
    const requests: TransportRequest[] = [];
    await withPreferenceHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        const call = async (method: string, params = {}) => {
          const answer = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
          if ('error' in answer) {
            throw new Error(JSON.stringify(answer.error));
          }
          return answer.result;
        };
        await call('desktop.task-preferences.save', {
          expectedRevision: 0,
          patch: { defaultInstructions: '保留原始依据', answerLanguage: 'zh-CN' },
        });
        await call('security.tools.save', {
          workspaceId: 'w1',
          scope: 'user',
          expectedRevision: 0,
          key: 'Read',
          enabled: false,
        });
        await host.createSession('task-a', 'w1');
        await call('session.submit', {
          sessionId: 'task-a',
          text: '开始',
          sandboxMode: 'danger-full-access',
        });
        await vi.waitFor(() => {
          expect(host.sessions.require('task-a').phase).toBe('idle');
        });
        expect(requests[0]?.tools?.map((tool) => tool.name)).not.toContain('Read');
        const log = await readSessionLog(host, 'w1', 'task-a');
        const prompt = log.find(({ value }) => value.type === 'system.prompt')?.value;
        expect(prompt).toMatchObject({ type: 'system.prompt' });
        expect(JSON.stringify(requests[0])).toContain('保留原始依据');
        expect(JSON.stringify(prompt)).toContain('保留原始依据');
        await call('desktop.task-preferences.save', {
          expectedRevision: 1,
          patch: { defaultInstructions: '更换默认' },
        });
        await call('session.submit', {
          sessionId: 'task-a',
          text: '继续',
          sandboxMode: 'danger-full-access',
        });
        await vi.waitFor(() => {
          expect(requests.length).toBe(2);
          expect(host.sessions.require('task-a').phase).toBe('idle');
        });
        expect(JSON.stringify(requests[1])).toContain('保留原始依据');
        expect(JSON.stringify(requests[1])).not.toContain('更换默认');
        expect(await call('desktop.restart.readiness')).toMatchObject({
          ready: false,
          blockers: ['client-state-unknown', 'background-state-unknown'],
        });
      },
      {
        id: 'preference-wire',
        async *stream(request) {
          requests.push(request);
          yield { type: 'message_start', messageId: 'm' };
          yield { type: 'text_delta', text: '完成' };
          yield { type: 'stop', reason: 'end_turn' };
        },
      },
    );
  });
});
