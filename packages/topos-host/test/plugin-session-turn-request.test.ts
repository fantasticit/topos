/**
 * **按轮认领时，认领者停的卡归这一轮。**
 *
 * 客户端按帧头的运行标识把行归位：同一轮的行排在一起，不同轮各成一段。认领者的呈现帧
 * 与运行开始帧用交给它的 `turn.runId`；提问卡与审批卡若另开一本日志、换一个运行标识，
 * 界面就把卡片当成另一轮，排到这一轮的回复之后、单独成段。
 *
 * 整会话持有的认领没有轮次，卡片仍走会话自己的日志本（既有行为）。
 *
 * 夹具中性：示例认领插件只认领以「交给插件」开头的一句；断言只落在帧头的运行标识上。
 */
import { describe, expect, it, vi } from 'vitest';

import type { PluginPermissionRequest } from '@topos/plugin-node-api';
import {
  sessionInputContribution,
  type PluginIdentity,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { createPluginSessionControl } from '@/plugin-session-control.js';

import {
  ACCESS,
  GATED_TOOL,
  callOptions,
  claimed,
  hostOptions,
  toolAccessFixture,
} from '@test/plugin-session-tools-support.js';
import { provisionModel, withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const CLAIMER: PluginIdentity = { id: '@fixture/claimer', version: '0.0.1', generation: 1 };
const CATALOG = syntheticPluginCatalog([
  syntheticPluginManifest({ id: CLAIMER.id, key: 'claimer' }),
]);
const SESSION = { sessionId: 's1', workspaceId: 'w1' };
const COMMAND = 'touch ../outside.txt';

function fixture(hold: boolean) {
  const registry = createPluginContributionRegistry();
  const seen: PluginSessionInputContext[] = [];
  registry.register(
    CLAIMER,
    'session-input',
    'main',
    sessionInputContribution({
      async claim(context) {
        seen.push(context);
        return hold
          ? { kind: 'claimed', start: () => undefined, holdSession: true }
          : { kind: 'claimed', start: () => undefined };
      },
    }),
  );
  return { registry, seen };
}

function permissionRequest(): PluginPermissionRequest {
  return {
    callId: 'native-1',
    toolName: '执行命令',
    input: { command: COMMAND },
    violation: {
      kind: 'command.exact',
      shell: 'bash',
      command: COMMAND,
      cwd: '/ws',
      sandboxMode: 'workspace-write',
    },
    sandboxMode: 'workspace-write',
    requester: { name: '示例执行方甲', product: 'seed-a' },
    category: 'command',
  };
}

async function claimedTurn(host: ToposHost) {
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await provisionModel(host);
  await host.createSession('s1', 'w1');
  const requestRuns: string[] = [];
  const emit = host.emitFrame.bind(host);
  vi.spyOn(host, 'emitFrame').mockImplementation((sessionId, frame) => {
    if (frame.kind === 'request') {
      requestRuns.push(frame.runId);
    }
    emit(sessionId, frame);
  });
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'session.submit',
    params: { sessionId: 's1', text: '交给插件', sandboxMode: 'read-only' },
  });
  expect('error' in response).toBe(false);
  return requestRuns;
}

async function parked(host: ToposHost) {
  await vi.waitFor(() => expect(host.requests.list('s1')).toHaveLength(1));
  return host.requests.list('s1')[0]!;
}

describe('按轮认领的卡片归这一轮', () => {
  it('提问卡与这一轮同一运行标识', async () => {
    const f = fixture(false);
    await withHost(
      async (host) => {
        const runs = await claimedTurn(host);
        const control = createPluginSessionControl(host, CLAIMER);
        const answer = control.ask(SESSION, { type: 'input', prompt: '继续吗？' });
        const slot = await parked(host);
        expect(runs).toEqual([f.seen[0]!.turn.runId]);
        host.answerRequest('s1', slot.id, { type: 'input', outcome: 'cancelled' });
        await answer;
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('审批卡与这一轮同一运行标识', async () => {
    const f = fixture(false);
    await withHost(
      async (host) => {
        const runs = await claimedTurn(host);
        const control = createPluginSessionControl(host, CLAIMER);
        const answer = control.askPermission(SESSION, permissionRequest());
        const slot = await parked(host);
        expect(runs).toEqual([f.seen[0]!.turn.runId]);
        host.answerRequest('s1', slot.id, { type: 'permission', decision: 'cancelled' });
        await answer;
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('会话工具访问的审批卡与这一轮同一运行标识', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const frames: { kind: string; runId: string; type?: string }[] = [];
      const emit = host.emitFrame.bind(host);
      vi.spyOn(host, 'emitFrame').mockImplementation((sessionId, frame) => {
        frames.push({
          kind: frame.kind,
          runId: frame.runId,
          ...(frame.kind === 'event' ? { type: (frame.event as { type: string }).type } : {}),
        });
        emit(sessionId, frame);
      });
      const control = await claimed(host, fixture);
      const waiting = control.tools(SESSION, ACCESS).call(GATED_TOOL, {}, callOptions('native-1'));
      await vi.waitFor(() => expect(host.requests.list('s1')).toHaveLength(1));
      const turn = frames.find((frame) => frame.type === 'run.started')!.runId;
      expect(frames.filter((frame) => frame.kind === 'request').map((f) => f.runId)).toEqual([
        turn,
      ]);
      host.answerRequest('s1', host.requests.list('s1')[0]!.id, {
        type: 'permission',
        decision: 'cancelled',
      });
      await waiting;
    }, hostOptions(fixture));
  });

  it('整会话持有的认领没有轮次：提问卡另用会话日志本', async () => {
    const f = fixture(true);
    await withHost(
      async (host) => {
        const runs = await claimedTurn(host);
        const control = createPluginSessionControl(host, CLAIMER);
        const answer = control.ask(SESSION, { type: 'input', prompt: '继续吗？' });
        const slot = await parked(host);
        expect(runs).toHaveLength(1);
        expect(runs[0]).not.toBe(f.seen[0]!.turn.runId);
        host.answerRequest('s1', slot.id, { type: 'input', outcome: 'cancelled' });
        await answer;
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });
});
