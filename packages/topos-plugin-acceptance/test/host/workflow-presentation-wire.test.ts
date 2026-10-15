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

import { replayHistoryInto } from '@/history-replay.js';
import { deliverEnvelope } from '@/envelope.js';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'workflow-presentation';
const CALL_ID = 'workflow-list-call';
const LOAD_CALL_ID = 'workflow-load-call';
const LOAD_NAME = 'release-review';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function workflowListTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'workflow-presentation',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        yield { type: 'tool_call_start', callId: CALL_ID, name: 'workflow_list' };
        yield { type: 'tool_call_input_delta', callId: CALL_ID, partialJson: '{}' };
        yield { type: 'tool_call_end', callId: CALL_ID };
        // 流式入参：回执跟在 pending 首帧之后发出，那一刻入参还没到。
        yield { type: 'tool_call_start', callId: LOAD_CALL_ID, name: 'workflow_load' };
        yield {
          type: 'tool_call_input_delta',
          callId: LOAD_CALL_ID,
          partialJson: JSON.stringify({ name: LOAD_NAME }),
        };
        yield { type: 'tool_call_end', callId: LOAD_CALL_ID };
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
  await new Promise<void>((resolve) => {
    let running = false;
    const listener = (envelope: AgentEnvelope): void => {
      seen.push(envelope);
      if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
        return;
      }
      if (envelope.phase === 'running') {
        running = true;
      } else if (running && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    };
    const stop = host.onEnvelope(listener);
    host.attach(listener, SESSION_ID);
    void host.submit(SESSION_ID, '列出可用流程', 'workspace-write');
  });
}

describe('Workflow 工具展示描述的持久纵切', () => {
  it('真实 manifest 产生回执，runtime 撤销后历史仍从日志快照恢复 App/UI 身份与摘要', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-subagent', '@topos/plugin-work', '@topos/plugin-workflow']),
    );
    try {
      const workflow = plugins.host.catalog.find(
        (entry) => entry.manifest.id === '@topos/plugin-workflow',
      );
      const declarations = workflow?.manifest.declares.tools ?? [];
      expect(
        declarations.map((tool) => ({
          id: tool.id,
          complete:
            tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
        })),
      ).toEqual([
        { id: 'workflow_load', complete: true },
        { id: 'workflow_start', complete: true },
        { id: 'workflow_list', complete: true },
      ]);
      const listDeclaration = declarations.find((tool) => tool.id === 'workflow_list');
      if (
        listDeclaration?.title === undefined ||
        listDeclaration.icon === undefined ||
        listDeclaration.presentation === undefined
      ) {
        throw new Error('Workflow 清单工具缺少完整展示描述。');
      }
      const expectedPresentation = {
        title: listDeclaration.title,
        tone: listDeclaration.presentation.tone,
        icon: listDeclaration.icon.name,
      };
      const loadSummary = declarations.find((tool) => tool.id === 'workflow_load')?.presentation
        ?.summary;
      expect(loadSummary).toBeDefined();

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
                frame.event.name === 'workflow_list',
            ),
          ).toBe(true);
          expect(
            liveFrames
              .filter((frame) => frame.kind === 'event')
              .map((frame) => toolPresentationReceiptOf(frame.event))
              .filter((receipt) => receipt?.callId === CALL_ID),
          ).toContainEqual({
            callId: CALL_ID,
            owner: '@topos/plugin-workflow',
            uiPresentation: expectedPresentation,
          });
          expect(
            liveFrames
              .filter((frame) => frame.kind === 'event')
              .map((frame) => toolPresentationReceiptOf(frame.event))
              .find((receipt) => receipt?.callId === LOAD_CALL_ID)?.uiPresentation.summary,
          ).toEqual(loadSummary);
          const liveTranscript = liveFrames.reduce(applyFrame, emptyTranscript());
          expect(liveTranscript.rows.find((item) => item.callId === LOAD_CALL_ID)?.summary).toBe(
            LOAD_NAME,
          );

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
            toolName: 'workflow_list',
            owner: '@topos/plugin-workflow',
            uiPresentation: expectedPresentation,
            descriptorDigest: expect.any(String),
            targetSeq: expect.any(Number),
            targetDigest: expect.any(String),
          });
          expect(
            records
              .map((record) =>
                record.value.type === 'extension'
                  ? toolPresentationReceiptOf(record.value.payload)
                  : undefined,
              )
              .find((receipt) => receipt?.callId === LOAD_CALL_ID)?.uiPresentation.summary,
          ).toEqual(loadSummary);

          await plugins.host.revoke();
          expect(
            plugins.host.registry.list().filter((contribution) => contribution.kind === 'tool'),
          ).toEqual([]);

          const replayed: AgentEnvelope[] = [];
          await replayHistoryInto({
            workspace,
            sessionId: SESSION_ID,
            emit: (envelope) => {
              return deliverEnvelope((wire) => replayed.push(wire), envelope);
            },
          });
          expect(replayed).toHaveLength(1);
          const [history] = replayed;
          if (history?.type !== 'frames') {
            throw new Error('Workflow 历史没有投影成批量帧信封。');
          }
          const transcript = framesOf([history]).reduce(applyFrame, emptyTranscript());
          const row = transcript.rows.find((item) => item.callId === CALL_ID);

          expect(row).toMatchObject({
            kind: 'tool',
            name: 'workflow_list',
            frozen: true,
            uiPresentation: expectedPresentation,
          });
          // owner 已撤销：摘要只能来自日志里封存的规格 + 已记录入参。
          expect(transcript.rows.find((item) => item.callId === LOAD_CALL_ID)?.summary).toBe(
            LOAD_NAME,
          );
          expect(processIdentityOf(row ?? { kind: 'tool' })).toEqual({
            label: expectedPresentation.title,
            tone: expectedPresentation.tone,
            icon: expectedPresentation.icon,
          });
        },
        {
          transport: workflowListTransport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
