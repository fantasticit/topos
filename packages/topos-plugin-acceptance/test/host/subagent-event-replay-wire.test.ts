import { openSessionLog, type SessionEvent } from '@topos/core';
import type { SessionReplay } from '@topos/core/observability';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { JsonRpcResponse } from '@/types.js';

import { openWorkspace, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

interface ReplayResult {
  readonly replay: SessionReplay;
}

const EVENTS = [
  { type: 'run.model', runId: 'run-1', model: 'demo' },
  {
    type: 'subagent.report',
    text:
      '子代理 #subagent-7 失败，以下是它的报告（只有结论，它的中间过程不在这里）：\n' +
      '只搬运日志中的正文。\n' +
      '（完整产出：locator=blob:sha256:private-report）',
    subagentId: 'subagent-7',
    status: 'failed',
    expert: 'reviewer',
    locator: 'blob:sha256:private-report',
  },
  {
    type: 'run.settled',
    runId: 'run-1',
    status: 'ok',
    usage: {
      inputTokens: 1,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 1,
      wallMs: 1,
    },
    steps: 1,
  },
] as const satisfies readonly SessionEvent[];

function resultOf(response: JsonRpcResponse): ReplayResult {
  if (!('result' in response)) {
    throw new Error(`RPC 失败：${JSON.stringify(response)}`);
  }
  return response.result as ReplayResult;
}

async function writeEvents(host: ToposHost, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append(EVENTS);
}

async function replayEntries(host: ToposHost, sessionId: string) {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'session.replay',
    params: { sessionId },
  });
  return resultOf(response).replay.runs[0]?.entries;
}

describe('Subagent 原生事件回放归 owner', () => {
  it('冻结 v1 报告在空目录、owner 活动与撤销后保持 canonical', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-subagent', '@topos/plugin-work']),
    );
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'subagent-empty');
          expect(await replayEntries(host, 'subagent-empty')).toEqual([
            {
              kind: 'subagent-report',
              seq: 2,
              text:
                '子代理 #subagent-7 失败，以下是它的报告（只有结论，它的中间过程不在这里）：\n' +
                '只搬运日志中的正文。\n' +
                '（完整产出：locator=blob:sha256:private-report）',
              subagentId: 'subagent-7',
              status: 'failed',
              expert: 'reviewer',
            },
          ]);
        },
        { pluginCatalog: [] },
      );

      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'subagent-active');
          const active = await replayEntries(host, 'subagent-active');
          expect(active).toEqual([
            {
              kind: 'subagent-report',
              seq: 2,
              text:
                '子代理 #subagent-7 失败，以下是它的报告（只有结论，它的中间过程不在这里）：\n' +
                '只搬运日志中的正文。\n' +
                '（完整产出：locator=blob:sha256:private-report）',
              subagentId: 'subagent-7',
              status: 'failed',
              expert: 'reviewer',
            },
          ]);

          await plugins.host.revoke();
          expect(await replayEntries(host, 'subagent-active')).toEqual(active);
        },
        {
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
