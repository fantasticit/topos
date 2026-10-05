import { openSessionLog, type SessionEvent } from '@topos/core';
import type { SessionReplay } from '@topos/core/observability';
import { EXTERNAL_MESSAGE_EVENT, EXTERNAL_RESULT_EVENT } from '@topos/plugin-external-agent';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { JsonRpcResponse } from '@/types.js';

import { openWorkspace, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

interface ReplayResult {
  readonly replay: SessionReplay;
}

const MESSAGE_TEXT = '已完成中间检查。';
const RESULT_TEXT = '外部任务执行结果：验证通过。';

const EVENTS = [
  { type: 'run.model', runId: 'run-1', model: 'demo' },
  {
    type: 'extension',
    extType: EXTERNAL_MESSAGE_EVENT,
    at: 101,
    durationMs: 7,
    payload: {
      text: MESSAGE_TEXT,
      key: 'private-message-key',
      taskId: 'private-message-task',
      instructionId: 'private-message-instruction',
      author: 'private-message-author',
      messageId: 'private-message-id',
      agent: 'private-message-agent',
      done: true,
    },
  },
  {
    type: 'extension',
    extType: EXTERNAL_RESULT_EVENT,
    at: 102,
    durationMs: 9,
    payload: {
      text: RESULT_TEXT,
      delivery: 'conversation',
      presentationRecorded: true,
      inputText: 'private-result-input',
      agentName: 'private-result-agent',
      bodyText: 'private-result-body',
      displayText: 'private-result-display',
      taskId: 'private-result-task',
      userId: 'private-result-user',
      workspaceId: 'private-result-workspace',
      instructionId: 'private-result-instruction',
      sessionId: 'private-result-session',
      status: 'completed',
      result: { kind: 'blob', id: 'private-result-blob' },
      key: 'private-result-key',
    },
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

const FALLBACK_ENTRIES = [
  {
    kind: 'other',
    seq: 2,
    at: 101,
    durationMs: 7,
    eventType: 'extension',
    extType: EXTERNAL_MESSAGE_EVENT,
  },
  {
    kind: 'other',
    seq: 3,
    at: 102,
    durationMs: 9,
    eventType: 'extension',
    extType: EXTERNAL_RESULT_EVENT,
  },
] as const;

describe('External Agent 会话事件回放归 owner', () => {
  it('仅在 owner 活动时暴露模型已读正文，空目录与撤销后均回落中性条目', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-external-agent', '@topos/plugin-work']),
    );
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'external-agent-empty');
          expect(await replayEntries(host, 'external-agent-empty')).toEqual(FALLBACK_ENTRIES);
        },
        { pluginCatalog: [] },
      );

      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'external-agent-active');
          const entries = await replayEntries(host, 'external-agent-active');
          expect(entries).toEqual([
            {
              kind: 'other',
              seq: 2,
              at: 101,
              durationMs: 7,
              eventType: 'extension',
              extType: EXTERNAL_MESSAGE_EVENT,
              extensionPayload: { text: MESSAGE_TEXT },
            },
            {
              kind: 'other',
              seq: 3,
              at: 102,
              durationMs: 9,
              eventType: 'extension',
              extType: EXTERNAL_RESULT_EVENT,
              extensionPayload: { text: RESULT_TEXT },
            },
          ]);
          const payloads = entries?.map((entry) =>
            entry.kind === 'other' ? entry.extensionPayload : undefined,
          );
          expect(JSON.stringify(payloads)).not.toMatch(
            /private-|key|taskId|instructionId|author|messageId|agent|done|delivery|presentationRecorded|inputText|agentName|bodyText|displayText|userId|workspaceId|sessionId|status|result/,
          );

          await plugins.host.revoke();
          expect(await replayEntries(host, 'external-agent-active')).toEqual(FALLBACK_ENTRIES);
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
