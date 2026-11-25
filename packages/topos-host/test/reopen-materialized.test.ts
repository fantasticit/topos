import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canonicalSessionEventDigest,
  type ModelTransport,
  openSessionLog,
  recoverPendingToolPresentations,
  toolPresentationMaterializationSnapshot,
} from '@topos/core';
import {
  createServerJournal,
  parseServerFrame,
  runScopedReplayFrameOf,
  TOOL_PRESENTATION_PENDING_TYPE,
  toolPresentationReceiptEvent,
} from '@topos/core/protocol';

import { toolExtensionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';
import { framesIn, openWorkspace, provisionModel, withHost } from '@test/support.js';

const SESSION = 'reopen-materialized';
const TEXT = 'fixture-message';

async function seed(host: ToposHost, completed: boolean, runId = 'original-run') {
  const workspace = await host.workspaceOf('w1');
  const message = {
    type: 'assistant.message' as const,
    text: TEXT,
    toolCalls: [{ callId: 'c1', name: 'opaque-tool' }],
  };
  const owner = '@fixture/presenter';
  const uiPresentation = { icon: 'plug', title: '操作', tone: 'indigo' };
  const descriptorDigest = createHash('sha256')
    .update(JSON.stringify({ owner, toolName: 'opaque-tool', uiPresentation }))
    .digest('hex');
  await workspace.events.append(SESSION, [
    { type: 'run.model', runId, model: 'fixture' },
    message,
    {
      type: 'extension',
      extType: TOOL_PRESENTATION_PENDING_TYPE,
      payload: {
        type: TOOL_PRESENTATION_PENDING_TYPE,
        targetDigest: canonicalSessionEventDigest(message),
        calls: [{ callId: 'c1', toolName: 'opaque-tool', owner, uiPresentation, descriptorDigest }],
      },
    },
  ]);
  if (completed) {
    await recoverPendingToolPresentations({
      log: openSessionLog({ store: workspace.events, sessionId: SESSION }),
    });
  }
}

function remember(host: ToposHost, withText: boolean) {
  const journal = createServerJournal({ runId: 'original-run' });
  host.emitFrame(
    SESSION,
    journal.event({ type: 'run.started', runId: 'original-run', sessionId: SESSION }),
  );
  if (withText) {
    host.emitFrame(
      SESSION,
      journal.event({ type: 'message.delta', channel: 'answer', text: TEXT }),
    );
    host.emitFrame(SESSION, journal.event({ type: 'message.end', channel: 'answer' }));
    host.emitFrame(
      SESSION,
      journal.event(
        toolPresentationReceiptEvent({
          callId: 'c1',
          owner: '@fixture/presenter',
          uiPresentation: { icon: 'plug', title: '操作', tone: 'indigo' },
        }),
      ),
    );
  }
}

function answers(seen: readonly AgentEnvelope[]) {
  return framesIn(seen).flatMap((raw) => {
    const parsed = parseServerFrame(raw);
    if (!parsed.ok || parsed.frame.kind !== 'event') {
      return [];
    }
    const event = runScopedReplayFrameOf(parsed.frame.event)?.event ?? parsed.frame.event;
    return event.type === 'message.delta' && event.channel === 'answer' ? [event.text] : [];
  });
}

async function open(host: ToposHost, seen: AgentEnvelope[]) {
  const listener = (envelope: AgentEnvelope) => seen.push(envelope);
  const stop = host.onEnvelope(listener);
  try {
    await host.replayHistory(listener, SESSION);
    await host.attach(listener, SESSION);
  } catch (error) {
    stop();
    throw error;
  }
  return { listener, stop };
}

describe('同一后台服务下重新打开已物化会话', () => {
  it('每个新客户端只收到一次已完成的原回复，重复 attach 也不重投', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession(SESSION, 'w1');
      await seed(host, true);
      remember(host, true);
      for (let index = 0; index < 2; index += 1) {
        const seen: AgentEnvelope[] = [];
        const { listener, stop } = await open(host, seen);
        try {
          expect(answers(seen)).toEqual([TEXT]);
          await host.attach(listener, SESSION);
          expect(answers(seen)).toEqual([TEXT]);
        } finally {
          stop();
        }
      }
    });
  });

  it('内存补发后新恢复的 pending 批次仍然交付，不能用当前尾部吞掉恢复结果', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession(SESSION, 'w1');
      await seed(host, false);
      remember(host, false);
      const seen: AgentEnvelope[] = [];
      const { stop } = await open(host, seen);
      try {
        expect(answers(seen)).toEqual([TEXT]);
      } finally {
        stop();
      }
      const reopened: AgentEnvelope[] = [];
      const next = await open(host, reopened);
      try {
        expect(answers(reopened)).toEqual([TEXT]);
      } finally {
        next.stop();
      }
    });
  });

  it.each([
    ['other-run', '@fixture/presenter'],
    ['original-run', '@fixture/other'],
  ])('调用标识被 %s / %s 复用时仍可恢复', async (runId, owner) => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession(SESSION, 'w1');
      await seed(host, true, runId);
      const journal = createServerJournal({ runId: 'original-run' });
      host.emitFrame(
        SESSION,
        journal.event(
          toolPresentationReceiptEvent({
            callId: 'c1',
            owner,
            uiPresentation: { icon: 'plug', title: '操作', tone: 'indigo' },
          }),
        ),
      );
      const seen: AgentEnvelope[] = [];
      const { stop } = await open(host, seen);
      try {
        expect(answers(seen)).toEqual([TEXT]);
      } finally {
        stop();
      }
    });
  });

  it('冷回放和没有内存帧时仍返回完整的持久消息', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seed(host, true);
      const seen: AgentEnvelope[] = [];
      const { stop } = await open(host, seen);
      try {
        expect(answers(seen)).toEqual([TEXT]);
      } finally {
        stop();
      }
    });
  });
});

it('真实运行完成后重新打开，工具前正文与最终回复均不重复', async () => {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/presenter', version: '1.0.0', generation: 1 },
    'tool',
    'Inspect',
    toolExtensionContribution(() => [
      {
        name: 'Inspect',
        description: '检查当前状态',
        inputSchema: { type: 'object', properties: {} },
        execute: async () => ({ ok: true, output: '完成' }),
      },
    ]),
    {
      id: 'Inspect',
      title: '检查状态',
      icon: { kind: 'symbol', name: 'plug' },
      presentation: { kind: 'descriptor', version: 1, tone: 'indigo' },
    },
  );
  let step = 0;
  const transport: ModelTransport = {
    id: 'reopen-real-run',
    async *stream() {
      step += 1;
      yield { type: 'message_start', messageId: `m${step}` };
      yield { type: 'text_delta', text: step === 1 ? 'before-tool' : 'final-answer' };
      if (step === 1) {
        yield { type: 'tool_call_start', callId: 'c1', name: 'Inspect' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
      }
      yield { type: 'stop', reason: step === 1 ? 'tool_use' : 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
  await withHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession(SESSION, 'w1');
      const first: AgentEnvelope[] = [];
      let running = false;
      let finish!: () => void;
      const done = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const stop = host.onEnvelope((envelope) => {
        if (envelope.type !== 'status' || envelope.sessionId !== SESSION) {
          return;
        }
        if (envelope.phase === 'running') {
          running = true;
        }
        if (running && (envelope.phase === 'idle' || envelope.phase === 'error')) {
          finish();
        }
      });
      const viewer = (envelope: AgentEnvelope) => first.push(envelope);
      const stopViewer = host.onEnvelope(viewer);
      try {
        await host.attach(viewer, SESSION);
        await host.submit(SESSION, 'inspect', 'workspace-write');
        await done;
      } finally {
        stop();
        stopViewer();
      }
      const workspace = await host.workspaceOf('w1');
      const records = await openSessionLog({
        store: workspace.events,
        sessionId: SESSION,
      }).records();
      expect(toolPresentationMaterializationSnapshot(records).completedBatches).toHaveLength(1);
      const reopened: AgentEnvelope[] = [];
      const next = await open(host, reopened);
      try {
        expect(answers(first)).toEqual(['before-tool', 'final-answer']);
        expect(answers(reopened)).toEqual(['before-tool', 'final-answer']);
      } finally {
        next.stop();
      }
    },
    {
      transport,
      pluginContributions: registry,
      pluginCatalog: syntheticPluginCatalog([
        syntheticPluginManifest({
          id: '@fixture/presenter',
          key: 'presenter',
          tools: [{ id: 'Inspect' }],
        }),
      ]),
    },
  );
});
