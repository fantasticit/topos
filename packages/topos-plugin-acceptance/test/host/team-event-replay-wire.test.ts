import { openSessionLog, type SessionEvent } from '@topos/core';
import type { SessionReplay } from '@topos/core/observability';
import { memberWakeupEvent } from '@topos/plugin-team';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { JsonRpcResponse } from '@/types.js';

import { openWorkspace, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

interface ReplayResult {
  readonly replay: SessionReplay;
}

const WAKEUP = memberWakeupEvent({
  workId: 'work-9',
  member: '审阅',
  status: 'failed',
});
const EVENTS = [
  { type: 'run.model', runId: 'run-1', model: 'demo' },
  WAKEUP,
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

describe('Team 原生事件回放归 owner', () => {
  it('冻结 v1 成员通知在空 catalog、owner 活动与撤销后保持 canonical', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-team', '@topos/plugin-work']),
    );
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'team-empty');
          expect(await replayEntries(host, 'team-empty')).toEqual([
            {
              kind: 'member-wakeup',
              seq: 2,
              text: WAKEUP.text,
              member: '审阅',
              workItemId: 'work-9',
              status: 'failed',
            },
          ]);
        },
        { pluginCatalog: [] },
      );

      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'team-active');
          const active = await replayEntries(host, 'team-active');
          expect(active).toEqual([
            {
              kind: 'member-wakeup',
              seq: 2,
              text: WAKEUP.text,
              member: '审阅',
              workItemId: 'work-9',
              status: 'failed',
            },
          ]);

          await plugins.host.revoke();
          expect(await replayEntries(host, 'team-active')).toEqual(active);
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
