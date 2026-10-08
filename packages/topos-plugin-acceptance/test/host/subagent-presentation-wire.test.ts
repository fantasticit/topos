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
import { processIdentityOf, toolIdentityOf } from '@topos/ui/shared/lib/agent-identity.js';

import { deliverEnvelope } from '@/envelope.js';
import { replayHistoryInto } from '@/history-replay.js';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'subagent-presentation';
const CALL_ID = 'subagent-experts-call';
const TOOL_NAME = 'subagent_experts';
const TOOL_NAMES = ['subagent_start', 'subagent_wait', TOOL_NAME] as const;
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function expertsTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'subagent-presentation',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        yield { type: 'tool_call_start', callId: CALL_ID, name: TOOL_NAME };
        yield { type: 'tool_call_input_delta', callId: CALL_ID, partialJson: '{}' };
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
      rejectCompletion(new Error('Subagent 展示纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('Subagent 展示纵切等待运行收场超时。')), 10_000);
  });
  try {
    host.attach(listener, SESSION_ID);
    const submitted = Promise.resolve().then(() =>
      host.submit(SESSION_ID, '查看可用 Agent', 'workspace-write'),
    );
    await Promise.race([Promise.all([submitted, completion]), timedOut]);
  } finally {
    clearTimeout(timeout);
    stop();
  }
}

describe('Subagent 工具展示描述的持久纵切', () => {
  it('三件 descriptor 原样落到身份上，真实回执在撤销后仍从日志恢复 App/UI 身份', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-subagent', '@topos/plugin-work']),
    );
    try {
      const subagent = plugins.host.catalog.find(
        (entry) => entry.manifest.id === '@topos/plugin-subagent',
      );
      const declarations = subagent?.manifest.declares.tools ?? [];
      expect(
        declarations.map((tool) => {
          const identity = toolIdentityOf(tool.id, {
            title: tool.title,
            tone: tool.presentation?.tone,
            icon: tool.icon?.name,
          });
          return {
            id: tool.id,
            complete:
              tool.title !== undefined &&
              tool.icon !== undefined &&
              tool.presentation !== undefined,
            descriptorIdentity:
              tool.title === identity.label &&
              tool.icon?.name === identity.icon &&
              tool.presentation?.tone === identity.tone,
          };
        }),
      ).toEqual(TOOL_NAMES.map((id) => ({ id, complete: true, descriptorIdentity: true })));
      const expertsDeclaration = declarations.find((tool) => tool.id === TOOL_NAME);
      if (
        expertsDeclaration?.title === undefined ||
        expertsDeclaration.icon === undefined ||
        expertsDeclaration.presentation === undefined
      ) {
        throw new Error('Subagent 专家清单工具缺少完整展示描述。');
      }
      const expectedPresentation = {
        title: expertsDeclaration.title,
        tone: expertsDeclaration.presentation.tone,
        icon: expertsDeclaration.icon.name,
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
            owner: '@topos/plugin-subagent',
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
            owner: '@topos/plugin-subagent',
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
            throw new Error('Subagent 历史没有投影成批量帧信封。');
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
          transport: expertsTransport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
