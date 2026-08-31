import { describe, expect, it, vi } from 'vitest';
import { openSessionLog, type ModelTransport } from '@topos/core';

import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';
import { kernelPluginRuntimeRegistrarOf } from '@/kernel-plugins.js';
import { createHostPluginAdapters } from '@/plugin-adapter.js';
import { createHostPluginRuntime, provideHostPluginRuntime } from '@/plugin-runtime.js';

import { openWorkspace, provisionModel, withHost } from '@/../test/support.js';

const DOCUMENT = {
  version: 1,
  items: [
    { type: 'input', id: 'topic', label: '研究主题' },
    { type: 'button', label: '提交', action: '分析研究主题' },
  ],
};
const ACTION = { kind: 'genui.action', action: '分析研究主题', values: { topic: '运行时' } };
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function rpc(host: ToposHost, method: string, params: Record<string, unknown>) {
  return dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
}

async function recordsOf(host: ToposHost, workspaceId = 'w1', sessionId = 's1') {
  const workspace = await host.workspaceOf(workspaceId);
  return openSessionLog({ store: workspace.events, sessionId }).records();
}

/** 只替换模型端点；工具安装、执行、记账、队列与下一轮运行都走真实宿主。 */
function renderingTransport() {
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const transport: ModelTransport = {
    id: 'genui-wire',
    async *stream() {
      calls += 1;
      yield { type: 'message_start', messageId: `m${String(calls)}` };
      if (calls === 1) {
        yield { type: 'tool_call_start', callId: 'ui-1', name: 'genui_render' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'ui-1',
          partialJson: JSON.stringify({ document: DOCUMENT }),
        };
        yield { type: 'tool_call_end', callId: 'ui-1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        await gate;
        yield { type: 'text_delta', text: '界面已就绪。' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
  return { transport, release };
}

async function startPanel(host: ToposHost) {
  await openWorkspace(host);
  await provisionModel(host);
  await host.createSession('s1', 'w1');
  await installRuntime(host);
  await host.submit('s1', '创建一个研究表单', 'workspace-write');
  await vi.waitFor(async () => {
    expect((await recordsOf(host)).map((record) => record.value)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'tool.result', name: 'genui_render', isError: false }),
      ]),
    );
  });
}

async function installRuntime(host: ToposHost) {
  // 与 main 相同的注册器、运行时与 Adapter；本用例不启动定时后台 worker。
  provideHostPluginRuntime(
    host,
    createHostPluginRuntime({
      process: host.process,
      registrar: await kernelPluginRuntimeRegistrarOf(host),
      adapters: createHostPluginAdapters({ host, processLock: undefined }),
    }),
  );
}

describe('生成式界面真实宿主接线', () => {
  it('默认目录安装工具，成功结果恢复面板，动作进入原会话只读队列并成为持久用户消息', async () => {
    const scripted = renderingTransport();
    await withHost(
      async (host) => {
        try {
          await startPanel(host);
          const panels = await rpc(host, '@topos/plugin-genui.panels', {
            workspaceId: 'w1',
            sessionId: 's1',
          });
          expect(panels).toMatchObject({
            result: { pending: [], panels: [{ id: 'ui-1', document: DOCUMENT }] },
          });
          const submitted = await rpc(host, '@topos/plugin-genui.submit', {
            workspaceId: 'w1',
            sessionId: 's1',
            document: DOCUMENT,
            action: ACTION.action,
            values: ACTION.values,
          });
          expect(submitted).toMatchObject({ result: { accepted: true } });
          expect(host.sessions.queueOf('s1')).toEqual([
            expect.objectContaining({
              text: JSON.stringify(ACTION),
              sandboxMode: 'read-only',
              workspaceId: 'w1',
            }),
          ]);
          // 等待期间切换工作区，队列仍必须恢复最初的显式作用域。
          await openWorkspace(host, 'w2');
          scripted.release();
          await vi.waitFor(async () => {
            const userMessages = (await recordsOf(host)).flatMap(({ value }) =>
              value.type === 'user.message' ? [value.text] : [],
            );
            expect(userMessages).toEqual(['创建一个研究表单', JSON.stringify(ACTION)]);
            expect(host.sessions.get('s1')?.phase).toBe('idle');
          });
          expect(await recordsOf(host, 'w2', 's1')).toEqual([]);
        } finally {
          scripted.release();
        }
      },
      { transport: scripted.transport },
    );
  });

  it('恢复只读面板以明确工作区和会话为准，停用后的动作不能进入队列', async () => {
    const scripted = renderingTransport();
    await withHost(
      async (host) => {
        try {
          await startPanel(host);
          await openWorkspace(host, 'w2');
          await host.createSession('s2', 'w2');
          expect(
            await rpc(host, '@topos/plugin-genui.panels', { workspaceId: 'w1', sessionId: 's1' }),
          ).toMatchObject({
            result: { pending: [], panels: [{ id: 'ui-1', document: DOCUMENT }] },
          });
          for (const target of [
            { workspaceId: 'w1', sessionId: 's2' },
            { workspaceId: 'w2', sessionId: 's1' },
          ]) {
            expect(await rpc(host, '@topos/plugin-genui.panels', target)).toMatchObject({
              result: { pending: [], panels: [] },
            });
          }
          expect(await rpc(host, 'capability.set', { id: 'genui', enabled: false })).toHaveProperty(
            'result',
          );
          expect(
            await rpc(host, '@topos/plugin-genui.submit', {
              workspaceId: 'w1',
              sessionId: 's1',
              document: DOCUMENT,
              action: ACTION.action,
              values: ACTION.values,
            }),
          ).toHaveProperty('error');
          expect(host.sessions.queueOf('s1')).toEqual([]);
          expect(host.sessions.queueOf('s2')).toEqual([]);
          scripted.release();
          await vi.waitFor(() => {
            expect(host.sessions.get('s1')?.phase).toBe('idle');
          });
        } finally {
          scripted.release();
        }
      },
      { transport: scripted.transport },
    );
  });

  it('重启后存在另一工作区的同名会话时，旧界面提交不能误投给缓存会话', async () => {
    const scripted = renderingTransport();
    scripted.release();
    await withHost(
      async (host, home) => {
        await startPanel(host);
        await vi.waitFor(() => {
          expect(host.sessions.get('s1')?.phase).toBe('idle');
        });
        await host.disposeAsync();
        const restarted = new ToposHost({
          home,
          homedir: home,
          env: {},
          transport: scripted.transport,
        });
        try {
          await openWorkspace(restarted, 'w2');
          await restarted.createSession('s1', 'w2');
          await installRuntime(restarted);
          expect(
            await rpc(restarted, '@topos/plugin-genui.panels', {
              workspaceId: 'w1',
              sessionId: 's1',
            }),
          ).toMatchObject({
            result: { pending: [], panels: [{ id: 'ui-1', document: DOCUMENT }] },
          });
          const before = await recordsOf(restarted, 'w2', 's1');
          expect(
            await rpc(restarted, '@topos/plugin-genui.submit', {
              workspaceId: 'w1',
              sessionId: 's1',
              document: DOCUMENT,
              action: ACTION.action,
              values: ACTION.values,
            }),
          ).toHaveProperty('error');
          expect(await recordsOf(restarted, 'w2', 's1')).toEqual(before);
          expect(restarted.sessions.queueOf('s1')).toEqual([]);
        } finally {
          await restarted.disposeAsync();
        }
      },
      { transport: scripted.transport },
    );
  });

  it('重启后目标会话不在缓存且当前选中其他工作区，仍按明确作用域恢复并提交', async () => {
    const scripted = renderingTransport();
    scripted.release();
    await withHost(
      async (host, home) => {
        await startPanel(host);
        await vi.waitFor(() => {
          expect(host.sessions.get('s1')?.phase).toBe('idle');
        });
        await host.disposeAsync();
        const restarted = new ToposHost({
          home,
          homedir: home,
          env: {},
          transport: scripted.transport,
        });
        try {
          await openWorkspace(restarted, 'w2');
          await installRuntime(restarted);
          expect(restarted.sessions.get('s1')).toBeUndefined();
          const submitted = await rpc(restarted, '@topos/plugin-genui.submit', {
            workspaceId: 'w1',
            sessionId: 's1',
            document: DOCUMENT,
            action: ACTION.action,
            values: ACTION.values,
          });
          expect(submitted).toMatchObject({ result: { accepted: true } });
          await vi.waitFor(async () => {
            const userMessages = (await recordsOf(restarted)).flatMap(({ value }) =>
              value.type === 'user.message' ? [value.text] : [],
            );
            expect(userMessages).toEqual(['创建一个研究表单', JSON.stringify(ACTION)]);
            expect(restarted.sessions.get('s1')).toMatchObject({
              phase: 'idle',
              workspaceId: 'w1',
            });
          });
          expect(restarted.selectedWorkspaceId).toBe('w2');
          expect(await recordsOf(restarted, 'w2', 's1')).toEqual([]);
        } finally {
          await restarted.disposeAsync();
        }
      },
      { transport: scripted.transport },
    );
  });
});
