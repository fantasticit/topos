import { expect, it, vi } from 'vitest';
import {
  ModelError,
  openSessionLog,
  toolPresentationMaterializationSnapshot,
  type ModelTransport,
} from '@topos/core';
import { TOOL_PRESENTATION_RECEIPT_TYPE, unknownAgentEvent } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';
import { toolExtensionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { createPluginSessionPresenter } from '@/plugin-session-presenter.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@host-test/synthetic-plugin.js';
import {
  attachTranscript,
  envelopeFrames,
  settlement,
  signalGate,
  transcriptSink,
} from '@acceptance-test/fixtures/message-lifecycle.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

it('真实主运行与外部呈现交错，回复中重开仍保持顺序', async () => {
  const release = signalGate();
  const transport: ModelTransport = {
    id: 'lifecycle-order',
    async *stream() {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: 'primary' };
      await release.promise;
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
  await withHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('order', 'w1');
      const live = transcriptSink();
      await attachTranscript(host, 'order', live);
      const text = signalGate();
      const ended = settlement(host, 'order');
      const observe: typeof live.listener = (envelope) => {
        if (
          envelopeFrames(envelope).some(
            (frame) =>
              frame.kind === 'event' &&
              frame.event.type === 'message.delta' &&
              frame.event.text === 'primary',
          )
        ) {
          text.resolve();
        }
      };
      const stop = host.onEnvelope(observe);
      await host.attach(observe, 'order');
      await host.submit('order', 'prompt', 'workspace-write');
      try {
        await text.promise;
        const owner = '@fixture/voice';
        const type = pluginEventType(owner, 'speech');
        await createPluginSessionPresenter(host, {
          id: owner,
          version: '1.0.0',
          generation: 1,
        }).present(
          { workspaceId: 'w1', sessionId: 'order' },
          [
            unknownAgentEvent(type, {
              type,
              speech: { messageId: 'b1', speaker: { name: '乙' }, text: 'secondary', done: true },
            }),
          ],
          { runId: 'external-r1' },
        );
        const next = transcriptSink();
        await attachTranscript(host, 'order', next);
        expect(live.texts).toEqual(['primary', 'secondary']);
        expect(next.texts).toEqual(live.texts);
      } finally {
        release.resolve();
        await ended.done;
        ended.stop();
        stop();
      }
    },
    { transport },
  );
});

function presentedTool() {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/presenter', version: '1.0.0', generation: 1 },
    'tool',
    'Inspect',
    toolExtensionContribution(() => [
      {
        name: 'Inspect',
        description: '检查',
        inputSchema: { type: 'object', properties: {} },
        execute: async () => ({ ok: true, output: '完成' }),
      },
    ]),
    {
      id: 'Inspect',
      title: '检查',
      icon: { kind: 'symbol', name: 'plug' },
      presentation: { kind: 'descriptor', version: 1, tone: 'indigo' },
    },
  );
  return {
    pluginContributions: registry,
    pluginCatalog: syntheticPluginCatalog([
      syntheticPluginManifest({
        id: '@fixture/presenter',
        key: 'presenter',
        tools: [{ id: 'Inspect' }],
      }),
    ]),
  };
}

it.each([false, true])(
  '回执写失败后恢复，客户端拒收内存=%s时仍完整且不重复',
  async (rejectMemory) => {
    const transport: ModelTransport = {
      id: 'lifecycle-storage-failure',
      async *stream() {
        yield { type: 'message_start', messageId: 'm1' };
        yield { type: 'text_delta', text: 'before' };
        yield { type: 'tool_call_start', callId: 'c1', name: 'Inspect' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
        yield { type: 'usage', usage: USAGE };
      },
    };
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('fault', 'w1');
        const workspace = await host.workspaceOf('w1');
        const append = workspace.events.appendIfTail;
        if (append === undefined) {
          throw new Error('fixture store requires CAS');
        }
        let injected = false;
        const spy = vi
          .spyOn(workspace.events as { appendIfTail: typeof append }, 'appendIfTail')
          .mockImplementation(async (stream, tail, records) => {
            if (
              !injected &&
              records.some(
                (value) =>
                  value.type === 'extension' && value.extType === TOOL_PRESENTATION_RECEIPT_TYPE,
              )
            ) {
              injected = true;
              throw new Error('injected receipt storage failure');
            }
            return append.call(workspace.events, stream, tail, records);
          });
        const first = transcriptSink();
        await attachTranscript(host, 'fault', first);
        const ended = settlement(host, 'fault');
        try {
          await host.submit('fault', 'inspect', 'workspace-write');
          await ended.done;
          spy.mockRestore();
          expect(injected).toBe(true);
          const log = openSessionLog({ store: workspace.events, sessionId: 'fault' });
          expect(toolPresentationMaterializationSnapshot(await log.records()).status).toBe(
            'pending',
          );
          const next = transcriptSink();
          let rejected = false;
          const listener: typeof next.listener = (envelope) => {
            if (rejectMemory && !rejected && envelope.type === 'frames') {
              rejected = true;
              throw new Error('injected memory delivery failure');
            }
            next.listener(envelope);
          };
          host.onEnvelope(listener);
          await host.replayHistory(listener, 'fault');
          await host.attach(listener, 'fault');
          expect(next.texts).toEqual(['before']);
          expect(first.texts).toEqual(['before']);
          expect(toolPresentationMaterializationSnapshot(await log.records()).status).toBe(
            'recovered',
          );
        } finally {
          spy.mockRestore();
          ended.stop();
        }
      },
      { transport, ...presentedTool() },
    );
  },
);

it.each(['cancel', 'error'] as const)('%s 后已发送的正文和思考段均收尾', async (mode) => {
  const text = signalGate();
  const transport: ModelTransport = {
    id: 'lifecycle-segment-end',
    async *stream(_request, context) {
      yield { type: 'message_start', messageId: 'partial' };
      yield { type: 'reasoning_delta', text: 'thinking' };
      yield { type: 'text_delta', text: 'partial' };
      if (mode === 'error') {
        throw new ModelError('MODEL_MALFORMED_STREAM', 'fixture failure', { retryable: false });
      }
      await new Promise<void>((_resolve, reject) => {
        const stop = (): void =>
          reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
        if (context.signal?.aborted) {
          stop();
        } else {
          context.signal?.addEventListener('abort', stop, { once: true });
        }
      });
    },
  };
  await withHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('end', 'w1');
      const view = transcriptSink();
      await attachTranscript(host, 'end', view);
      const ended = settlement(host, 'end');
      const observe: typeof view.listener = (envelope) => {
        if (
          envelopeFrames(envelope).some(
            (frame) =>
              frame.kind === 'event' &&
              frame.event.type === 'message.delta' &&
              frame.event.channel === 'answer',
          )
        ) {
          text.resolve();
        }
      };
      const stop = host.onEnvelope(observe);
      await host.attach(observe, 'end');
      try {
        await host.submit('end', 'prompt', 'workspace-write');
        await text.promise;
        if (mode === 'cancel') {
          host.interruptSession('end');
        }
        await ended.done;
        const rows = view.state.rows.filter(
          (row) => row.kind === 'think' || (row.kind === 'text' && row.role === 'assistant'),
        );
        expect(rows.map((row) => row.text)).toEqual(['thinking', 'partial']);
        expect(rows.every((row) => row.frozen)).toBe(true);
      } finally {
        stop();
        ended.stop();
      }
    },
    { transport },
  );
});
