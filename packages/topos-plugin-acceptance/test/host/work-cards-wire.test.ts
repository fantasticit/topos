/**
 * 工作项清单卡与活动行的**生产 Wire**（硬切 C4，design §23.9）：真实 catalog 激活工作项插件 →
 * 真实 Host 跑一轮 `work_create` → 线上出现 owner 的键控描述符帧 → App 的转录折叠把它画成
 * 一张带条目标记的通用卡；工作项工具卡的摘要来自 manifest 声明的规格（U4）。
 *
 * 平台这一侧一个工作项的词都不认：卡与活动行都是插件命名空间下的通用描述符。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { parseServerFrame, type ServerFrame } from '@topos/core/protocol';
import { parsePluginEventType } from '@topos/plugin-contract';
import { WORK_ACTIVITY_EVENT, WORK_CARD_EVENT } from '@topos/plugin-work';
import { applyFrame, emptyTranscript } from '@topos/app/transcript';

import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'work-cards';
const CALL_ID = 'work-create-call';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const INPUT = JSON.stringify({ id: 'w1', title: '把校验器修好', scope: 'session' });

function createTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'work-cards',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        yield { type: 'tool_call_start', callId: CALL_ID, name: 'work_create' };
        yield { type: 'tool_call_input_delta', callId: CALL_ID, partialJson: INPUT };
        yield { type: 'tool_call_end', callId: CALL_ID };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '建好了' };
        yield { type: 'stop', reason: 'end_turn' };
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
      rejectDone(new Error('工作项清单卡纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  try {
    host.attach(listener, SESSION_ID);
    await host.submit(SESSION_ID, '建一项', 'workspace-write');
    await done;
  } finally {
    stop();
  }
}

function displaysOf(frames: readonly ServerFrame[], type: string): readonly unknown[] {
  return frames.flatMap((frame) =>
    frame.kind === 'event' && frame.event.type === '$unknown' && frame.event.unknownType === type
      ? [(frame.event.payload as { readonly display: unknown }).display]
      : [],
  );
}

describe('工作项清单卡与活动行的生产 Wire', () => {
  it('真实运行发出键控清单卡与活动行，App 转录画成带标记的通用卡', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-work']));
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const seen: AgentEnvelope[] = [];
          await runToIdle(host, seen);
          const frames = framesOf(seen);

          expect(parsePluginEventType(WORK_CARD_EVENT)?.pluginId).toBe('@topos/plugin-work');
          expect(displaysOf(frames, WORK_ACTIVITY_EVENT)).toContainEqual(
            expect.objectContaining({
              key: 'item:w1',
              placement: 'activity',
              correlation: { key: 'w1' },
              activity: { kindLabel: '工作项', status: 'pending', statusLabel: '待办' },
            }),
          );

          const transcript = frames.reduce(applyFrame, emptyTranscript());
          const card = transcript.rows.find(
            (row) =>
              row.kind === 'view' &&
              row.view?.placement !== 'activity' &&
              row.viewKey?.startsWith('run:'),
          );
          expect(card?.pluginOwner).toBe('@topos/plugin-work');
          expect(card?.view).toMatchObject({
            title: '任务列表',
            state: '0/1',
            icon: 'circle-notch',
          });
          const block = card?.view?.blocks[0];
          expect(block?.kind === 'items' ? block.items : []).toEqual([
            expect.objectContaining({ label: '把校验器修好', mark: 'pending', key: 'item:w1' }),
          ]);
          // 只喂活动面板的那一行不上屏（转录只认卡）。
          expect(
            transcript.rows.filter(
              (row) => row.kind === 'view' && row.view?.placement === 'activity',
            ),
          ).toHaveLength(1);
          // 工具卡的摘要来自 owner 在 manifest 里声明的规格（取入参顶层的 `title`）。
          expect(transcript.rows.find((row) => row.callId === CALL_ID)?.summary).toBe(
            '把校验器修好',
          );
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
