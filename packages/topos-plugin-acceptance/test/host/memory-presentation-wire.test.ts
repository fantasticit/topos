import { describe, expect, it } from 'vitest';

import {
  openSessionLog,
  type ModelStreamChunk,
  type ModelTransport,
  type TransportRequest,
} from '@topos/core';
import {
  parseServerFrame,
  toolPresentationReceiptOf,
  type ServerFrame,
} from '@topos/core/protocol';
import { applyFrame, emptyTranscript } from '@topos/app/transcript';
import { processIdentityOf } from '@topos/ui/shared/lib/agent-identity.js';

import { deliverEnvelope } from '@/envelope.js';
import { replayHistoryInto } from '@/history-replay.js';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'memory-presentation';
const CALL_ID = 'memory-search-call';
const TOOL_NAME = 'memory_search';
const REMOVE_CALL_ID = 'memory-remove-call';
const REMOVE_TOOL = 'memory_remove';
const REMOVED_ID = 'mem-42';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function memorySearchTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'memory-presentation',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        yield { type: 'tool_call_start', callId: CALL_ID, name: TOOL_NAME };
        yield {
          type: 'tool_call_input_delta',
          callId: CALL_ID,
          partialJson: '{"text":"不存在的记忆"}',
        };
        yield { type: 'tool_call_end', callId: CALL_ID };
        yield { type: 'tool_call_start', callId: REMOVE_CALL_ID, name: REMOVE_TOOL };
        yield {
          type: 'tool_call_input_delta',
          callId: REMOVE_CALL_ID,
          partialJson: `{"id":"${REMOVED_ID}","expectedRevision":1}`,
        };
        yield { type: 'tool_call_end', callId: REMOVE_CALL_ID };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function framesOf(envelopes: readonly AgentEnvelope[]): readonly ServerFrame[] {
  const raw = envelopes.flatMap((envelope): readonly unknown[] => {
    if (envelope.type === 'frame') {
      return [envelope.frame];
    }
    return envelope.type === 'frames' ? envelope.frames : [];
  });
  return raw.flatMap((value) => {
    const decoded = parseServerFrame(value);
    return decoded.ok ? [decoded.frame] : [];
  });
}

async function runToIdle(host: ToposHost, seen: AgentEnvelope[]): Promise<void> {
  let running = false;
  let resolveCompletion!: () => void;
  let rejectCompletion!: (error: unknown) => void;
  const completion = new Promise<void>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });
  const listener = (envelope: AgentEnvelope): void => {
    seen.push(envelope);
    if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      resolveCompletion();
    } else if (running && envelope.phase === 'error') {
      rejectCompletion(new Error('Memory 展示纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('Memory 展示纵切等待运行收场超时。')), 10_000);
  });
  try {
    host.attach(listener, SESSION_ID);
    const submitted = Promise.resolve().then(() =>
      host.submit(SESSION_ID, '检索已有记忆', 'workspace-write'),
    );
    await Promise.race([Promise.all([submitted, completion]), timedOut]);
  } finally {
    clearTimeout(timeout);
    stop();
  }
}

describe('Memory 工具展示描述的持久纵切', () => {
  it('四件 descriptor 原样落到身份上，真实调用的回执与摘要在撤销后仍从日志恢复', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-memory', '@topos/plugin-work']),
    );
    try {
      const memory = plugins.host.catalog.find(
        (entry) => entry.manifest.id === '@topos/plugin-memory',
      );
      const declarations = memory?.manifest.declares.tools ?? [];
      expect(
        declarations.map((tool) => ({
          id: tool.id,
          complete:
            tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
        })),
      ).toEqual([
        { id: 'memory_write', complete: true },
        { id: 'memory_search', complete: true },
        { id: 'memory_update', complete: true },
        { id: 'memory_remove', complete: true },
      ]);
      for (const declaration of declarations) {
        if (
          declaration.title === undefined ||
          declaration.icon === undefined ||
          declaration.presentation === undefined
        ) {
          throw new Error(`Memory 工具 ${declaration.id} 缺少完整展示描述。`);
        }
        expect(
          processIdentityOf({
            kind: 'tool',
            name: declaration.id,
            uiPresentation: {
              title: declaration.title,
              tone: declaration.presentation.tone,
              icon: declaration.icon.name,
            },
          }),
        ).toEqual({
          label: declaration.title,
          tone: declaration.presentation.tone,
          icon: declaration.icon.name,
        });
      }
      const searchDeclaration = declarations.find((tool) => tool.id === TOOL_NAME);
      if (
        searchDeclaration?.title === undefined ||
        searchDeclaration.icon === undefined ||
        searchDeclaration.presentation === undefined
      ) {
        throw new Error('Memory 检索工具缺少完整展示描述。');
      }
      const expectedPresentation = {
        title: searchDeclaration.title,
        tone: searchDeclaration.presentation.tone,
        icon: searchDeclaration.icon.name,
      };

      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const seen: AgentEnvelope[] = [];
          await runToIdle(host, seen);

          const liveFrames = framesOf(seen);
          expect(
            liveFrames.some(
              (frame) =>
                frame.kind === 'event' &&
                frame.event.type === 'tool.started' &&
                frame.event.callId === CALL_ID &&
                frame.event.name === TOOL_NAME,
            ),
          ).toBe(true);
          expect(
            liveFrames
              .filter((frame) => frame.kind === 'event')
              .map((frame) => toolPresentationReceiptOf(frame.event))
              .filter((receipt) => receipt?.callId === CALL_ID),
          ).toContainEqual({
            callId: CALL_ID,
            owner: '@topos/plugin-memory',
            uiPresentation: expectedPresentation,
          });

          // 摘要规格（C2-5 / G2 U4）：删除取记忆标识，检索不声明；App 已无内置摘要表。
          expect(
            liveFrames
              .filter((frame) => frame.kind === 'event')
              .map((frame) => toolPresentationReceiptOf(frame.event))
              .find((receipt) => receipt?.callId === REMOVE_CALL_ID)?.uiPresentation.summary,
          ).toEqual({ from: 'input', fields: ['id'] });
          const liveTranscript = liveFrames.reduce(applyFrame, emptyTranscript());
          expect(liveTranscript.rows.find((item) => item.callId === REMOVE_CALL_ID)?.summary).toBe(
            REMOVED_ID,
          );
          expect(
            liveTranscript.rows.find((item) => item.callId === CALL_ID)?.summary,
          ).toBeUndefined();

          const workspace = await host.workspaceOf('w1');
          const records = await openSessionLog({
            store: workspace.events,
            sessionId: SESSION_ID,
          }).records();
          const persistedReceipt = records
            .map((record) =>
              record.value.type === 'extension'
                ? toolPresentationReceiptOf(record.value.payload)
                : undefined,
            )
            .find((receipt) => receipt?.callId === CALL_ID);
          expect(persistedReceipt).toMatchObject({
            callId: CALL_ID,
            toolName: TOOL_NAME,
            owner: '@topos/plugin-memory',
            uiPresentation: expectedPresentation,
            descriptorDigest: expect.any(String),
            targetSeq: expect.any(Number),
            targetDigest: expect.any(String),
          });

          await plugins.host.revoke();
          expect(
            plugins.host.registry.list().filter((contribution) => contribution.kind === 'tool'),
          ).toEqual([]);

          const replayed: AgentEnvelope[] = [];
          await replayHistoryInto({
            workspace,
            sessionId: SESSION_ID,
            emit: (envelope) => deliverEnvelope((wire) => replayed.push(wire), envelope),
          });
          expect(replayed).toHaveLength(1);
          const [history] = replayed;
          if (history?.type !== 'frames') {
            throw new Error('Memory 历史没有投影成批量帧信封。');
          }
          const transcript = framesOf([history]).reduce(applyFrame, emptyTranscript());
          const row = transcript.rows.find((item) => item.callId === CALL_ID);

          expect(row).toMatchObject({
            kind: 'tool',
            name: TOOL_NAME,
            frozen: true,
            uiPresentation: expectedPresentation,
          });
          expect(transcript.rows.find((item) => item.callId === REMOVE_CALL_ID)?.summary).toBe(
            REMOVED_ID,
          );
          expect(processIdentityOf(row ?? { kind: 'tool' })).toEqual({
            label: expectedPresentation.title,
            tone: expectedPresentation.tone,
            icon: expectedPresentation.icon,
          });
        },
        {
          transport: memorySearchTransport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
