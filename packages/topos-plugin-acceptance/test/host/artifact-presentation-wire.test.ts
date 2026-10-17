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

const SESSION_ID = 'artifact-presentation';
const CALL_ID = 'artifact-search-call';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function artifactSearchTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'artifact-presentation',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        yield { type: 'tool_call_start', callId: CALL_ID, name: 'artifact_search' };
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
      rejectCompletion(new Error('Artifact 展示纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('Artifact 展示纵切等待运行收场超时。')), 10_000);
  });
  try {
    host.attach(listener, SESSION_ID);
    const submitted = Promise.resolve().then(() =>
      host.submit(SESSION_ID, '检索已有产物', 'workspace-write'),
    );
    await Promise.race([Promise.all([submitted, completion]), timedOut]);
  } finally {
    clearTimeout(timeout);
    stop();
  }
}

describe('Artifact 工具展示描述的持久纵切', () => {
  it('真实 manifest 产生回执，runtime 撤销后历史仍从日志快照恢复 App/UI 身份', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-artifact']));
    try {
      const artifact = plugins.host.catalog.find(
        (entry) => entry.manifest.id === '@topos/plugin-artifact',
      );
      const declarations = artifact?.manifest.declares.tools ?? [];
      expect(
        declarations.map((tool) => ({
          id: tool.id,
          complete:
            tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
        })),
      ).toEqual([
        { id: 'artifact_draft', complete: true },
        { id: 'artifact_publish', complete: true },
        { id: 'artifact_search', complete: true },
        { id: 'artifact_read', complete: true },
        { id: 'collab_page_read', complete: true },
        { id: 'collab_page_edit', complete: true },
      ]);
      for (const declaration of declarations) {
        if (
          declaration.title === undefined ||
          declaration.icon === undefined ||
          declaration.presentation === undefined
        ) {
          throw new Error(`Artifact 工具 ${declaration.id} 缺少完整展示描述。`);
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
      const searchDeclaration = declarations.find((tool) => tool.id === 'artifact_search');
      if (
        searchDeclaration?.title === undefined ||
        searchDeclaration.icon === undefined ||
        searchDeclaration.presentation === undefined
      ) {
        throw new Error('Artifact 检索工具缺少完整展示描述。');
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
                frame.event.name === 'artifact_search',
            ),
          ).toBe(true);
          expect(
            liveFrames
              .filter((frame) => frame.kind === 'event')
              .map((frame) => toolPresentationReceiptOf(frame.event))
              .filter((receipt) => receipt?.callId === CALL_ID),
          ).toContainEqual({
            callId: CALL_ID,
            owner: '@topos/plugin-artifact',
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
            toolName: 'artifact_search',
            owner: '@topos/plugin-artifact',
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
            throw new Error('Artifact 历史没有投影成批量帧信封。');
          }
          const transcript = framesOf([history]).reduce(applyFrame, emptyTranscript());
          const row = transcript.rows.find((item) => item.callId === CALL_ID);

          expect(row).toMatchObject({
            kind: 'tool',
            name: 'artifact_search',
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
          transport: artifactSearchTransport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
