import { describe, expect, it, vi } from 'vitest';
import type { ModelTransport, TransportRequest } from '@topos/core';
import { dispatchControl } from '@/control.js';
import { withModelHost } from '@/../test/model-test-support.js';
import { saveModelGroup } from '@/model-settings.js';
import { type RunSubmit, ToposHost } from '@/host.js';
import { readModelDoc, mutateModelDoc } from '@/model-doc.js';

async function submit(host: ToposHost, groupId: string, inputId: string) {
  const result = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'session.submit',
    params: {
      sessionId: 's',
      text: inputId,
      sandboxMode: 'read-only',
      inputId,
      modelSelection: { kind: 'group', groupId },
    },
  });
  if ('error' in result) {
    throw Object.assign(new Error(result.error.message), result.error.data);
  }
  return result;
}

describe('模型组实际提交', () => {
  it('真实传输使用采用模型，重启后已有输入不双发、未派发输入只在显式恢复时采用原决策', async () => {
    const requests: TransportRequest[] = [];
    const transport: ModelTransport = {
      id: 'group-recorder',
      async *stream(request) {
        requests.push(request);
        yield { type: 'message_start', messageId: String(requests.length) };
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      },
    };
    await withModelHost(
      async (host, home) => {
        await host.createWorkspace('w', 'w');
        await host.createSession('s', 'w');
        for (const id of ['a', 'b']) {
          await host.upsertModel(
            { id, displayName: id, baseUrl: 'http://127.0.0.1:9/v1', model: id, fillUsage: [] },
            undefined,
          );
        }
        await host.selectModel('a');
        const group = await saveModelGroup(host.process.docs, host.userId, 0, {
          name: '组',
          strategy: 'rotate',
          reselection: 'input',
          members: ['b', 'a'].map((profileId) => ({ profileId, enabled: true })),
        });
        await submit(host, group.id, 'done');
        await vi.waitFor(() => expect(host.sessions.require('s').phase).toBe('idle'));
        expect(requests.map((one) => one.model)).toEqual(['b']);
        // 在采用落盘与派发之间中断；不伪造 user.message 或自动恢复发送。
        const { acceptModelGroup } = await import('@/model-groups.js');
        const accepted = await acceptModelGroup(
          host.process.docs,
          host.userId,
          { groupId: group.id, workspaceId: 'w', sessionId: 's', inputId: 'interrupted' },
          await readModelDoc(host.process.docs),
        );
        await host.dispose();
        const restarted = new ToposHost({
          home,
          homedir: home,
          env: {},
          transport,
          deferPluginBackgroundServices: true,
        });
        try {
          restarted.selectWorkspace('w');
          expect(requests).toHaveLength(1);
          const other = await saveModelGroup(restarted.process.docs, restarted.userId, 1, {
            name: '另一组',
            strategy: 'order',
            members: [{ profileId: 'a', enabled: true }],
          });
          await expect(submit(restarted, other.id, 'done')).rejects.toMatchObject({
            code: 'MODEL_INPUT_CONFLICT',
          });
          await submit(restarted, group.id, 'done');
          expect(requests).toHaveLength(1);
          await submit(restarted, group.id, 'interrupted');
          await vi.waitFor(() => expect(restarted.sessions.require('s').phase).toBe('idle'));
          expect(requests.map((one) => one.model)).toEqual(['b', accepted.profile.remoteModelId]);
        } finally {
          await restarted.dispose();
        }
      },
      { transport },
    );
  });
  it('准入固定完整参数，排队与重复输入不重选，认证目的地变化拒绝运行', async () => {
    const runs: RunSubmit[] = [];
    await withModelHost(
      async (host) => {
        await host.createWorkspace('w', 'w');
        await host.createSession('s', 'w');
        for (const id of ['a', 'b']) {
          await host.upsertModel(
            { id, displayName: id, baseUrl: 'http://127.0.0.1:9/v1', model: id, fillUsage: [] },
            `secret-${id}`,
          );
        }
        await host.selectModel('a');
        const group = await saveModelGroup(host.process.docs, host.userId, 0, {
          name: '组',
          strategy: 'rotate',
          reselection: 'input',
          members: ['a', 'b'].map((profileId) => ({ profileId, enabled: true })),
        });
        await submit(host, group.id, 'first');
        await submit(host, group.id, 'second');
        await submit(host, group.id, 'second');
        expect(runs).toHaveLength(1);
        const queued = host.sessions.queueOf('s');
        expect(queued).toHaveLength(1);
        expect(queued[0]?.modelProfileId).toBe('b');
        expect(JSON.stringify(queued)).not.toContain('secret-');
        const history = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'model.group.history',
          params: { workspaceId: 'w', sessionId: 's' },
        });
        expect(history).toMatchObject({
          result: {
            decisions: expect.arrayContaining([
              expect.objectContaining({
                profileId: 'b',
                source: { sourceKey: 'legacy-b', sourceTitle: 'b' },
              }),
            ]),
          },
        });
        expect(JSON.stringify(history)).not.toContain('credentialBoundary');
        expect(JSON.stringify(history)).not.toContain('secret-');
        await mutateModelDoc(host.process.docs, (doc) => ({
          doc: {
            ...doc,
            profiles: doc.profiles.map((one) =>
              one.id === 'b' ? { ...one, remoteModelId: 'edited' } : one,
            ),
          },
          result: undefined,
        }));
        // 放行使用准入时的档案，不跟随当前配置重选或套用新参数。
        host.sessions.setPhase('s', 'idle');
        await host.resumeQueued('s', queued[0]!);
        expect(runs[1]?.modelProfileId).toBe('b');
        const selected = (runs[1] as RunSubmit & { selectedModel?: unknown }).selectedModel;
        expect(selected).toMatchObject({ profile: { remoteModelId: 'b' } });
        const doc = await readModelDoc(host.process.docs);
        await mutateModelDoc(host.process.docs, () => ({
          doc: { ...doc, channelSecrets: { ...doc.channelSecrets, 'legacy-b': 'changed' } },
          result: undefined,
        }));
        await expect(host.resumeQueued('s', queued[0]!)).rejects.toMatchObject({
          code: 'MODEL_SELECTION_STALE',
        });
      },
      {
        driver: async (host, run) => {
          runs.push(run);
          host.sessions.setPhase(run.sessionId, 'running');
          host.runBudget.release(run.budgetLease);
        },
      },
    );
  });
});
