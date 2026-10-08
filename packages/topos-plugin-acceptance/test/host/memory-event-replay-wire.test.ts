import { openSessionLog, type SessionEvent } from '@topos/core';
import type { SessionReplay } from '@topos/core/observability';
import { MEMORY_CONTEXT_EVENT, memoryContextEvent } from '@topos/plugin-memory';
import { pluginKeyOf } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { JsonRpcResponse } from '@/types.js';

import { openWorkspace, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

interface ReplayResult {
  readonly replay: SessionReplay;
}

const MEMORY_TEXT = '发布之前先核对迁移脚本';

const EVENTS = [
  { type: 'run.model', runId: 'run-1', model: 'demo' },
  memoryContextEvent(
    {
      text: `<topos-memory-context>${MEMORY_TEXT}</topos-memory-context>`,
      query: '怎么发布',
      runId: 'private-run-id',
      turnId: 'private-turn-id',
      records: [
        {
          text: MEMORY_TEXT,
          id: 'private-memory-id',
          revision: 9,
          scope: 'workspace',
          recall: 'relevant',
          source: 'model',
          reasons: ['semantic'],
        },
      ],
      budget: { limitTokens: 512, usedTokens: 20, truncated: false },
      retrieval: {
        scannedRecords: 11,
        alwaysRecords: 1,
        lexicalHits: 2,
        lexicalAccepted: 2,
        semanticHits: 3,
        semanticAccepted: 1,
        exactHits: 0,
        filteredLowConfidence: 1,
        limitedRankEntries: 4,
        candidateCount: 3,
      },
      fallback: [],
    },
    102,
  ),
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

/**
 * owner 在、撤销后、空 catalog 三态得到同一个条目：owner 在时由投影产出（owner 由平台按注册者
 * 填写），不在时由事件写入期封存的描述还原（owner 取类型里的键）——不再降为「其他记录」。
 */
const PRESENTED_ENTRIES = [
  {
    kind: 'presented',
    seq: 2,
    at: 102,
    eventType: 'extension',
    extType: MEMORY_CONTEXT_EVENT,
    owner: pluginKeyOf('@topos/plugin-memory'),
    display: {
      tag: '参考记忆',
      title: '本轮参考了 1 条记忆',
      blocks: [{ kind: 'text', text: MEMORY_TEXT, format: 'prose' }],
    },
  },
] as const;

describe('Memory 会话事件回放归 owner', () => {
  it('owner 在、撤销后与空 catalog 三态都是同一个 presented：缺席时由封存描述还原', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-memory']));
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'memory-empty');
          expect(await replayEntries(host, 'memory-empty')).toEqual(PRESENTED_ENTRIES);
        },
        { pluginCatalog: [] },
      );

      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'memory-active');
          const entries = await replayEntries(host, 'memory-active');
          expect(entries).toEqual(PRESENTED_ENTRIES);
          expect(JSON.stringify(entries?.[0])).not.toMatch(
            /private-|query|runId|turnId|revision|scope|recall|source|reasons|budget|retrieval/,
          );

          await plugins.host.revoke();
          expect(await replayEntries(host, 'memory-active')).toEqual(PRESENTED_ENTRIES);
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
