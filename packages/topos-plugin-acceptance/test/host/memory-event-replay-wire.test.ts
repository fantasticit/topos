import { openSessionLog, type SessionEvent } from '@topos/core';
import type { SessionReplay } from '@topos/core/observability';
import { MEMORY_CONTEXT_EVENT, memoryContextEvent } from '@topos/plugin-memory';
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
  {
    type: 'memory.injected',
    scope: 'workspace',
    text: '旧日志中的记忆正文',
    source: 'MEMORY.md',
    at: 101,
    durationMs: 7,
  },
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

const FALLBACK_ENTRIES = [
  {
    kind: 'memory',
    seq: 2,
    at: 101,
    durationMs: 7,
    scope: 'workspace',
    text: '旧日志中的记忆正文',
    source: 'MEMORY.md',
  },
  {
    kind: 'other',
    seq: 3,
    at: 102,
    eventType: 'extension',
    extType: MEMORY_CONTEXT_EVENT,
  },
] as const;

describe('Memory 会话事件回放归 owner', () => {
  it('冻结 v1 事件始终 canonical，扩展事件只在 owner 活动时提供最小展示载荷', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-memory']));
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'memory-empty');
          expect(await replayEntries(host, 'memory-empty')).toEqual(FALLBACK_ENTRIES);
        },
        { pluginCatalog: [] },
      );

      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'memory-active');
          const entries = await replayEntries(host, 'memory-active');
          expect(entries).toEqual([
            {
              kind: 'memory',
              seq: 2,
              at: 101,
              durationMs: 7,
              scope: 'workspace',
              text: '旧日志中的记忆正文',
              source: 'MEMORY.md',
            },
            {
              kind: 'other',
              seq: 3,
              at: 102,
              eventType: 'extension',
              extType: MEMORY_CONTEXT_EVENT,
              extensionPayload: {
                records: [{ text: MEMORY_TEXT }],
                degraded: false,
              },
            },
          ]);
          expect(JSON.stringify(entries?.[1])).not.toMatch(
            /private-|query|runId|turnId|revision|scope|recall|source|reasons|budget|retrieval/,
          );

          await plugins.host.revoke();
          expect(await replayEntries(host, 'memory-active')).toEqual(FALLBACK_ENTRIES);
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
