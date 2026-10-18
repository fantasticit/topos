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

const SESSION_ID = 'team-presentation';
const CALL_ID = 'team-start-call';
const TOOL_NAME = 'team_start';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function teamStartTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'team-presentation',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        // 管理面是延迟加载的一组：先加载，`team_start` 从下一步起才在表上。
        yield { type: 'tool_call_start', callId: 'load', name: 'load_capability' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'load',
          partialJson: JSON.stringify({ names: ['team-admin'] }),
        };
        yield { type: 'tool_call_end', callId: 'load' };
        yield { type: 'stop', reason: 'tool_use' };
      } else if (current === 1) {
        yield { type: 'tool_call_start', callId: CALL_ID, name: TOOL_NAME };
        yield {
          type: 'tool_call_input_delta',
          callId: CALL_ID,
          partialJson: '{"name":"product-strategy-team"}',
        };
        yield { type: 'tool_call_end', callId: CALL_ID };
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
      rejectCompletion(new Error('团队展示纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('团队展示纵切等待运行收场超时。')), 10_000);
  });
  try {
    host.attach(listener, SESSION_ID);
    const submitted = Promise.resolve().then(() =>
      host.submit(SESSION_ID, '召集团队处理任务', 'workspace-write'),
    );
    await Promise.race([Promise.all([submitted, completion]), timedOut]);
  } finally {
    clearTimeout(timeout);
    stop();
  }
}

describe('团队工具展示描述的持久纵切', () => {
  it('真实 manifest 产生回执，runtime 撤销后历史仍从日志快照恢复 App/UI 身份', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-subagent', '@topos/plugin-team', '@topos/plugin-work']),
    );
    try {
      const team = plugins.host.catalog.find((entry) => entry.manifest.id === '@topos/plugin-team');
      expect(team?.manifest.capability.requires).toEqual(['@topos/plugin-work']);
      const declarations = team?.manifest.declares.tools ?? [];
      expect(
        declarations.map((tool) => ({
          id: tool.id,
          complete:
            tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
        })),
      ).toEqual([
        { id: 'blackboard_write', complete: true },
        { id: 'blackboard_read', complete: true },
        { id: 'team_start', complete: true },
        { id: 'team_create', complete: true },
        { id: 'expert_create', complete: true },
      ]);
      for (const declaration of declarations) {
        if (
          declaration.title === undefined ||
          declaration.icon === undefined ||
          declaration.presentation === undefined
        ) {
          throw new Error(`团队工具 ${declaration.id} 缺少完整展示描述。`);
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
      const startDeclaration = declarations.find((tool) => tool.id === TOOL_NAME);
      if (
        startDeclaration?.title === undefined ||
        startDeclaration.icon === undefined ||
        startDeclaration.presentation === undefined
      ) {
        throw new Error('团队召集工具缺少完整展示描述。');
      }
      const expectedPresentation = {
        title: startDeclaration.title,
        tone: startDeclaration.presentation.tone,
        icon: startDeclaration.icon.name,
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
            liveFrames.some(
              (frame) =>
                frame.kind === 'event' &&
                frame.event.type === 'tool.finished' &&
                frame.event.callId === CALL_ID &&
                frame.event.name === TOOL_NAME &&
                frame.event.status === 'ok',
            ),
          ).toBe(true);
          expect(
            liveFrames
              .filter((frame) => frame.kind === 'event')
              .map((frame) => toolPresentationReceiptOf(frame.event))
              .filter((receipt) => receipt?.callId === CALL_ID),
          ).toContainEqual({
            callId: CALL_ID,
            owner: '@topos/plugin-team',
            uiPresentation: expectedPresentation,
          });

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
            owner: '@topos/plugin-team',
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
            throw new Error('团队历史没有投影成批量帧信封。');
          }
          const transcript = framesOf([history]).reduce(applyFrame, emptyTranscript());
          const row = transcript.rows.find((item) => item.callId === CALL_ID);

          expect(row).toMatchObject({
            kind: 'tool',
            name: TOOL_NAME,
            frozen: true,
            uiPresentation: expectedPresentation,
          });
          expect(processIdentityOf(row ?? { kind: 'tool' })).toEqual({
            label: expectedPresentation.title,
            tone: expectedPresentation.tone,
            icon: expectedPresentation.icon,
          });
        },
        {
          transport: teamStartTransport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
