/**
 * **Wire**（硬切 C3b）：真实宿主 + 真实资料库插件发布 / 取代一份文件，App 转录只经通用
 * `files` 文件块画出文件区；插件撤销后回放不凭空长出文件行。
 *
 * 转录这一侧（`@topos/app/transcript`）不认识资料库插件：它只认命名空间帧上的文件块，
 * owner 由平台从事件类型解析。文件块走跑完就散的 agent 帧，不进会话日志——回放里没有
 * 文件行，那一半由组合根的实时查询补（owner 撤销后查询不可用即无行，是明确的降级）。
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

const SESSION_ID = 'file-block-transcript';
const OWNER = '@topos/plugin-artifact';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

type Turn =
  | { readonly tool: string; readonly input: Readonly<Record<string, unknown>> }
  | { readonly text: string };

/** 两次运行：先写一版报告，再读、改写一版——第二版取代第一版。 */
const TURNS: readonly Turn[] = [
  { tool: 'Write', input: { path: 'out/report.md', contents: '第一版' } },
  { text: '发好了' },
  { tool: 'Read', input: { path: 'out/report.md' } },
  { tool: 'Write', input: { path: 'out/report.md', contents: '第二版内容' } },
  { text: '改好了' },
];

function scriptedTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'file-block-transcript',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = TURNS[turn] ?? { text: '结束' };
      const callId = `call-${String(turn)}`;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(turn)}` };
      if ('tool' in current) {
        yield { type: 'tool_call_start', callId, name: current.tool };
        yield { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(current.input) };
        yield { type: 'tool_call_end', callId };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: current.text };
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

async function runToIdle(host: ToposHost, prompt: string, seen: AgentEnvelope[]): Promise<void> {
  let running = false;
  let settle!: (error?: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = (error) => (error === undefined ? resolve() : reject(error));
  });
  const listener = (envelope: AgentEnvelope): void => {
    seen.push(envelope);
    if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      settle();
    } else if (running && envelope.phase === 'error') {
      settle(new Error('文件块纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  try {
    host.attach(listener, SESSION_ID);
    await Promise.all([host.submit(SESSION_ID, prompt, 'workspace-write'), done]);
  } finally {
    stop();
  }
}

describe('真实发布 / 取代经通用文件块进 App 转录', () => {
  it('实时：取代者一行、标出它顶替了谁，旧版不上屏；撤销 owner 后回放不凭空长出文件行', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set([OWNER]));
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const seen: AgentEnvelope[] = [];
          await runToIdle(host, '发布报告', seen);
          await runToIdle(host, '再发一版', seen);

          const live = framesOf(seen).reduce(applyFrame, emptyTranscript());
          const files = live.rows.filter((row) => row.kind === 'file');
          const shown = surfaceRows(live.rows).filter((row) => row.kind === 'file');

          expect(files).toHaveLength(2);
          expect(files.every((row) => row.pluginOwner === OWNER)).toBe(true);
          expect(shown).toHaveLength(1);
          const [current] = shown;
          const previous = files.find((row) => row.fileId !== current?.fileId);
          expect(current?.name).toContain('report.md');
          expect(current?.supersedes).toBe(previous?.fileId);
          expect(previous?.status).toBe('superseded');

          await plugins.host.revoke();
          const workspace = await host.workspaceOf('w1');
          const replayed: AgentEnvelope[] = [];
          await replayHistoryInto({
            workspace,
            sessionId: SESSION_ID,
            emit: (envelope) => deliverEnvelope((wire) => replayed.push(wire), envelope),
          });
          const history = framesOf(replayed).reduce(applyFrame, emptyTranscript());

          expect(history.rows.some((row) => row.kind === 'text')).toBe(true);
          expect(history.rows.filter((row) => row.kind === 'file')).toEqual([]);
        },
        {
          transport: scriptedTransport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
