/**
 * 工作项工具卡吸收的**生产 Wire**（design §23.9「工具卡吸收」）：真实 catalog 激活工作项插件 →
 * 真实 Host 跑 `work_update` → owner 发同键吸收卡，App 上屏时藏起同 owner 的那张工具卡；
 * 回查不到标题的那次调用不吸收、原工具卡照常。插件撤销后回放只读封存描述符，吸收照旧。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { parseServerFrame, type ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript, surfaceRows } from '@topos/app/transcript';

import { deliverEnvelope } from '@/envelope.js';
import { replayHistoryInto } from '@/history-replay.js';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'work-tool-absorb';
const UPDATE_CALL = 'work-update-call';
const MISSING_CALL = 'work-query-missing';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const TURNS: readonly (readonly (readonly [string, string, string])[])[] = [
  [
    [
      'work-create-call',
      'work_create',
      JSON.stringify({ id: 'w1', title: '把校验器修好', scope: 'session' }),
    ],
  ],
  [
    [UPDATE_CALL, 'work_update', JSON.stringify({ id: 'w1', status: 'in_progress' })],
    [MISSING_CALL, 'work_query', JSON.stringify({ id: 'gone' })],
  ],
];

function createTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'work-tool-absorb',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      const calls = TURNS[current];
      if (calls === undefined) {
        yield { type: 'text_delta', text: '好了' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        for (const [callId, name, input] of calls) {
          yield { type: 'tool_call_start', callId, name };
          yield { type: 'tool_call_input_delta', callId, partialJson: input };
          yield { type: 'tool_call_end', callId };
        }
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function framesOf(envelopes: readonly AgentEnvelope[]): readonly ServerFrame[] {
  return envelopes
    .flatMap((envelope): readonly unknown[] => {
      if (envelope.type === 'frame') {
        return [envelope.frame];
      }
      return envelope.type === 'frames' ? envelope.frames : [];
    })
    .flatMap((value) => {
      const decoded = parseServerFrame(value);
      return decoded.ok ? [decoded.frame] : [];
    });
}

async function runToIdle(host: ToposHost, seen: AgentEnvelope[]): Promise<void> {
  let running = false;
  let resolveDone!: () => void;
  let rejectDone!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  const listener = (envelope: AgentEnvelope): void => {
    seen.push(envelope);
    if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      resolveDone();
    } else if (running && envelope.phase === 'error') {
      rejectDone(new Error('工具卡吸收纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  try {
    host.attach(listener, SESSION_ID);
    await host.submit(SESSION_ID, '推进', 'workspace-write');
    await done;
  } finally {
    stop();
  }
}

function expectAbsorbed(frames: readonly ServerFrame[]): void {
  const rows = surfaceRows(frames.reduce(applyFrame, emptyTranscript()).rows);
  // 回查到标题的那次：工具卡被同 owner 的吸收卡替换。
  expect(rows.some((row) => row.kind === 'tool' && row.callId === UPDATE_CALL)).toBe(false);
  const card = rows.find((row) => row.kind === 'view' && row.absorbs?.callId === UPDATE_CALL);
  expect(card?.pluginOwner).toBe('@topos/plugin-work');
  expect(card?.view).toMatchObject({ title: '任务列表', summary: '把校验器修好 → 运行中' });
  // 工具成功、但回查不到那一项的那次：不吸收，原工具卡照常。
  expect(rows.some((row) => row.kind === 'tool' && row.callId === MISSING_CALL)).toBe(true);
  expect(rows.some((row) => row.absorbs?.callId === MISSING_CALL)).toBe(false);
}

describe('工作项工具卡吸收的生产 Wire', () => {
  it('实时与插件撤销后的回放都显示吸收后的卡；回查不到时保留工具卡', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-work']));
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const seen: AgentEnvelope[] = [];
          await runToIdle(host, seen);
          expectAbsorbed(framesOf(seen));

          await plugins.host.revoke();
          const replayed: AgentEnvelope[] = [];
          await replayHistoryInto({
            workspace: await host.workspaceOf('w1'),
            sessionId: SESSION_ID,
            emit: (envelope) => deliverEnvelope((wire) => replayed.push(wire), envelope),
          });
          expectAbsorbed(framesOf(replayed));
        },
        {
          transport: createTransport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
