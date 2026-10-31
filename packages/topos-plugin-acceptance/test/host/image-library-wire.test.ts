/**
 * **Wire**：生成的图进「本轮产物」（`topos-assistant-process-summary` design 裁决 6）。
 *
 * 真实宿主 + 真实图像生成插件 + 真实资料库插件：宿主打开用户作用域、按插件代签发对等调用
 * 端口 → 生图工具落盘后经 `library.publish-file` 交给资料库 → 资料库造好的带文件块的发布帧
 * 经宿主帧管道上线 → App 转录模型（`@topos/app/transcript`）画出产物文件行。重开会话从日志
 * 回放，同一批帧（含跨轮重画的取代帧）回到各自那一轮。
 *
 * 判据停在 App 的转录模型（文件行的 owner / 标识 / 旧版标记），不到 DOM：文件行怎么画由 App
 * 自己的单元用例守，这里要证的是「链条接通」——任何一段断开（作用域没签发端口、清单没声明
 * 依赖、契约字段对不上、帧没上线或没落盘），文件行就不在。唯一的替身是网络与模型传输层。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ModelStreamChunk, ModelTransport } from '@topos/core';
import { parseServerFrame, type ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript, surfaceRows } from '@topos/app/transcript';
import { artifactLibraryFor } from '@topos/plugin-artifact';
import {
  IMAGE_DELIVERY_FAILED_CODE,
  IMAGE_GENERATION_MODEL_SLOT,
} from '@topos/plugin-image-generation';

import { deliverEnvelope } from '@/envelope.js';
import { replayHistoryInto } from '@/history-replay.js';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { assignModel, openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'image-library';
const LIBRARY = '@topos/plugin-artifact';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-image-generation', LIBRARY]),
  );
});

afterAll(async () => {
  await plugins.dispose();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubImageEndpoint(): void {
  vi.stubGlobal('fetch', async () => {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ data: [{ b64_json: Buffer.from(PNG_BYTES).toString('base64') }] }),
    } as unknown as Response;
  });
}

/**
 * 每次运行：先调一次生图（同一落点），再收尾。两次运行即「跨轮重画同一张图」。
 *
 * 落点**刻意不在交付目录 `out/` 里**：资料库在轮次末会兜底收录 `out/`，落在那里的话即使
 * 交付链整条断开，本轮产物里照样有这张图，用例分不出是谁送进去的（变异检验实测过）。
 */
function drawsEachRun(): ModelTransport {
  let call = 0;
  return {
    id: 'draws-each-run',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      call += 1;
      yield { type: 'message_start', messageId: `m${String(call)}` };
      if (call % 2 === 1) {
        const callId = `c${String(call)}`;
        yield { type: 'tool_call_start', callId, name: 'image_generate' };
        yield {
          type: 'tool_call_input_delta',
          callId,
          partialJson: JSON.stringify({ prompt: '一只橘猫', path: 'images/cat.png' }),
        };
        yield { type: 'tool_call_end', callId };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '画好了。' };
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

/** 线上编码之后的实时帧（与界面收到的同一形状），跑到这一轮落回 idle。 */
async function runToIdle(host: ToposHost, prompt: string, seen: AgentEnvelope[]): Promise<void> {
  let running = false;
  let settle!: (error?: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = (error) => (error === undefined ? resolve() : reject(error));
  });
  const listener = (envelope: AgentEnvelope): void => {
    deliverEnvelope((wire) => seen.push(wire), envelope);
    if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      settle();
    } else if (running && envelope.phase === 'error') {
      settle(new Error('生图入库纵切运行失败。'));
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

function fileRowsOf(frames: readonly ServerFrame[]) {
  const transcript = frames.reduce(applyFrame, emptyTranscript());
  return {
    all: transcript.rows.filter((row) => row.kind === 'file'),
    shown: surfaceRows(transcript.rows).filter((row) => row.kind === 'file'),
    rows: transcript.rows,
  };
}

describe('真实宿主：生成的图经资料库进本轮产物', () => {
  it('实时出现产物文件行；跨轮重画后旧版被标记，重开会话与实时一致', async () => {
    stubImageEndpoint();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await assignModel(host, IMAGE_GENERATION_MODEL_SLOT.key, 'p1');
        await openWorkspace(host);
        await host.createSession(SESSION_ID, 'w1');
        const seen: AgentEnvelope[] = [];
        await runToIdle(host, '画一只橘猫', seen);
        await runToIdle(host, '再画一次', seen);

        // 资料库真的收下了：缺省只列每条链的最新一环，第二版取代第一版，溯源记着生图工具。
        const workspace = await host.workspaceOf('w1');
        const stored = await artifactLibraryFor(workspace).search({ sessionId: SESSION_ID });
        expect(stored.map((entry) => entry.artifact.origin.tool)).toEqual(['image_generate']);
        const latest = stored[0]?.artifact;
        expect(latest?.supersedes).toBeDefined();

        // 实时：两行都归资料库；第一版标成旧版、不再上屏，第二版标出它顶替了谁。
        const live = fileRowsOf(framesOf(seen));
        expect(live.all.map((row) => row.pluginOwner)).toEqual([LIBRARY, LIBRARY]);
        expect(live.shown.map((row) => row.fileId)).toEqual([latest?.id]);
        expect(live.shown[0]?.supersedes).toBe(latest?.supersedes);
        expect(live.all.find((row) => row.fileId === latest?.supersedes)?.status).toBe(
          'superseded',
        );
        // 交付走的是正常路径：没有交付失败的告示。
        expect(
          live.rows.some((row) => row.kind === 'notice' && row.name === IMAGE_DELIVERY_FAILED_CODE),
        ).toBe(false);

        // 重开会话：从日志回放，文件行与旧版标记与实时那一屏一致，各自归入产出它的那一轮。
        const replayed: AgentEnvelope[] = [];
        await replayHistoryInto({
          workspace,
          sessionId: SESSION_ID,
          emit: (envelope) => deliverEnvelope((wire) => replayed.push(wire), envelope),
        });
        const history = fileRowsOf(framesOf(replayed));
        expect(history.all.map((row) => [row.pluginOwner, row.fileId, row.status])).toEqual(
          live.all.map((row) => [row.pluginOwner, row.fileId, row.status]),
        );
        expect(history.all.map((row) => row.runId)).toEqual(live.all.map((row) => row.runId));
        expect(history.shown.map((row) => row.fileId)).toEqual([latest?.id]);
      },
      {
        transport: drawsEachRun(),
        pluginContributions: plugins.host.registry,
        pluginCatalog: plugins.host.catalog,
      },
    );
  });
});
