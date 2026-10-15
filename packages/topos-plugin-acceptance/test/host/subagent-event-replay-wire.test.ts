/**
 * 子代理报告事件的回放（硬切 C5）：owner 活动时由它投影成通用 `presented`（诊断页「子代理回报」），
 * 空目录与撤销后由事件写入时封存的历史卡描述符还原——第二级来源只读事件自身，不问在线插件。
 */
import { openSessionLog, type SessionEvent } from '@topos/core';
import {
  childSessionIdOf,
  renderSubagentReport,
  subagentReportEvent,
  SUBAGENT_REPORT_EVENT,
} from '@topos/plugin-subagent';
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

const TEXT = renderSubagentReport({
  id: 'subagent-7',
  status: 'failed',
  summary: '只搬运日志中的正文。',
  locator: 'blob:sha256:private-report',
});

function eventsFor(sessionId: string): readonly SessionEvent[] {
  return [
    { type: 'run.model', runId: 'run-1', model: 'demo' },
    subagentReportEvent({
      payload: {
        text: TEXT,
        subagentId: 'subagent-7',
        status: 'failed',
        expert: 'reviewer',
        locator: 'blob:sha256:private-report',
      },
      childSessionId: childSessionIdOf(sessionId, 'subagent-7'),
      title: '草稿审稿人',
    }),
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
  ];
}

function resultOf(response: JsonRpcResponse): ReplayResult {
  if (!('result' in response)) {
    throw new Error(`RPC 失败：${JSON.stringify(response)}`);
  }
  return response.result as ReplayResult;
}

async function writeEvents(host: ToposHost, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append(eventsFor(sessionId));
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

/** 封存的历史卡（第二级来源）：标签是类别词，标题是称呼。 */
const SEALED = {
  kind: 'presented',
  seq: 2,
  eventType: 'extension',
  extType: SUBAGENT_REPORT_EVENT,
  display: expect.objectContaining({ title: '草稿审稿人', tag: '子代理', state: '失败' }),
};

describe('子代理报告事件的回放', () => {
  it('owner 活动时按 owner 投影；空目录与撤销后读封存的历史卡', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-subagent', '@topos/plugin-work']),
    );
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'subagent-empty');
          expect(await replayEntries(host, 'subagent-empty')).toEqual([
            expect.objectContaining(SEALED),
          ]);
        },
        { pluginCatalog: [] },
      );

      await withHost(
        async (host) => {
          await openWorkspace(host);
          await writeEvents(host, 'subagent-active');
          expect(await replayEntries(host, 'subagent-active')).toEqual([
            expect.objectContaining({
              kind: 'presented',
              seq: 2,
              extType: SUBAGENT_REPORT_EVENT,
              display: {
                title: 'reviewer',
                tag: '子代理回报',
                summary: '未完成',
                state: TEXT.split('\n')[0],
                blocks: [{ kind: 'text', text: TEXT, format: 'plain' }],
              },
            }),
          ]);

          await plugins.host.revoke();
          expect(await replayEntries(host, 'subagent-active')).toEqual([
            expect.objectContaining(SEALED),
          ]);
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
