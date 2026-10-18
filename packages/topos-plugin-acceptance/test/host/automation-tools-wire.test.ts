/**
 * 定时任务四件工具要真的**装到模型面前**（TDD 的 Wire 那一步）。
 *
 * 写了工具、导出了、有一整份用例——但组合根没装它，模型的工具表里根本没有它，等于
 * 没做。本仓真出过这个形态（`orphanJobsOf`：有实现、有用例、有导出，全仓零调用者）。
 *
 * 判据落在**传输层收到的请求**上：那是模型真正看见的那一份。`agent.tools` 不作数
 * ——core 那边修过一个正是两者不一致的缺陷。
 *
 * 还要钉住第二条：**工具与那一节提示词必须同进同出**。这一块与外观那一族不同，它
 * *有*一节提示词（`58-automation.md`，`when: automation`）——少工具，模型读着一段教它
 * 建定时任务的说明却一件都调不了；少标志，整份系统提示词当场装不出来。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type {
  ModelStreamChunk,
  ModelTransport,
  ProcessContext,
  TransportRequest,
} from '@topos/core';
import { daemonHeartbeatPath, serializeHeartbeat } from '@topos/core/health';
import { schedulerProgressPath, serializeSchedulerProgress } from '@topos/plugin-automation/node';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const AUTOMATION_TOOLS = [
  'automation_create',
  'automation_list',
  'automation_update',
  'automation_delete',
];
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-automation']));
});

afterAll(async () => {
  await plugins?.dispose();
});

/**
 * 定时任务这一组是延迟加载的（`openspec/changes/topos-deferred-capabilities`）：第一步先加载，
 * 组内工具从第二步起在表上，那一节正文随加载结果送达。
 */
async function* loadAutomation(callId: string): AsyncIterable<ModelStreamChunk> {
  yield { type: 'tool_call_start', callId, name: 'load_capability' };
  yield {
    type: 'tool_call_input_delta',
    callId,
    partialJson: JSON.stringify({ names: ['automation'] }),
  };
  yield { type: 'tool_call_end', callId };
  yield { type: 'stop', reason: 'tool_use' };
  yield { type: 'usage', usage: USAGE };
}

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (requests.length === 1) {
        yield* loadAutomation('load');
        return;
      }
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 模型这一轮真正**看见**的东西：工具表，以及系统提示词的原文。 */
async function seenByModel(disabled: readonly string[] = []): Promise<{
  readonly tools: readonly string[];
  readonly system: string;
  readonly delivered: string;
}> {
  const transport = recordingTransport();
  await withHost(
    async (host: ToposHost) => {
      if (disabled.length > 0) {
        await writeDisabledCapabilities(host.process.docs, new Set(disabled));
      }
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-automation', 'w1');
      await host.submit('s-automation', '每天早上给我一份进展汇总', 'workspace-write');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
    },
    {
      transport,
      pluginCatalog: plugins.host.catalog,
      pluginContributions: plugins.host.registry,
    },
  );
  const request = transport.requests[0];
  const system = (request?.messages ?? []).find(
    (message) => (message as { role?: string }).role === 'system',
  );
  const last = transport.requests.at(-1);
  return {
    // 加载之后的那一步（关掉这一块时加载工具本身不在表上，那一步的表同样没有它们）。
    tools: (last?.tools ?? []).map((tool) => tool.name),
    system: JSON.stringify(system ?? {}),
    // 加载结果：那一节的正文随它送达，不进系统提示词。
    delivered: JSON.stringify(
      (last?.messages ?? []).filter((message) => (message as { role?: string }).role === 'tool'),
    ),
  };
}

describe('定时任务四件工具的接线', () => {
  it('四件都在模型的工具表里', async () => {
    const { tools } = await seenByModel();

    expect(AUTOMATION_TOOLS.filter((name) => !tools.includes(name))).toEqual([]);
  });

  it('那一节提示词与工具同进同出——两者少任何一样都不响', async () => {
    const { tools, system, delivered } = await seenByModel();

    expect({
      tools: tools.includes('automation_create'),
      section: delivered.includes('automation_create'),
      // 加载之前系统提示词里只有索引行，那一节正文不常驻。
      resident: system.includes('automation_create'),
    }).toEqual({ tools: true, section: true, resident: false });
  });

  it('这一块关得掉：拨一下，四件工具与那一节提示词一起没有', async () => {
    const { tools, system, delivered } = await seenByModel(['automation']);

    expect({
      present: AUTOMATION_TOOLS.filter((name) => tools.includes(name)),
      section: system.includes('automation_create') || delivered.includes('automation_create'),
    }).toEqual({ present: [], section: false });
  });
});

/**
 * **插件自己的心跳探针在工具执行时现读，不在 Host 装配时截一份状态。**
 *
 * 这条状态属于 Automation 插件：它从通用运行上下文拿数据根，再读标准心跳记录。
 * Host 若在装配时替插件截一份状态，一条会话先打开、后台服务后起来时，这一轮会一直
 * 停在「未运行」——一句每次都说得出口、而且是假的坏消息，且沿途一处都不报错。
 *
 * 判据因此落在**装配之后、工具执行之前**写入运行中心跳这一刻：现读看得见它，快照
 * 看不见。那个时刻本身是产线上真有的——模型的第一次应答就发生在装配之后。
 */
describe('后台服务那一格是每次现问的', () => {
  async function seedRunningState(
    process_: Pick<ProcessContext, 'home' | 'layout'>,
    userId: string,
  ): Promise<void> {
    const heartbeatPath = daemonHeartbeatPath(process_.home);
    const progressPath = schedulerProgressPath(process_.layout, userId);
    const now = Date.now();
    await Promise.all([
      mkdir(path.dirname(heartbeatPath), { recursive: true }),
      mkdir(path.dirname(progressPath), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(
        heartbeatPath,
        serializeHeartbeat({
          version: 1,
          pid: process.pid,
          startedEpochMs: now - 1_000,
          beatEpochMs: now,
          supervision: 'platform',
          beatIntervalMs: 5_000,
          lifecycle: 'running',
        }),
        'utf8',
      ),
      writeFile(
        progressPath,
        serializeSchedulerProgress({
          version: 1,
          startedEpochMs: now - 1_000,
          lastRoundEpochMs: now,
          intervalMs: 30_000,
          lifecycle: 'running',
        }),
        'utf8',
      ),
    ]);
  }

  function transportStartingDaemonMidRun(holder: { host?: ToposHost }): ModelTransport & {
    readonly requests: TransportRequest[];
  } {
    const requests: TransportRequest[] = [];
    let asked = false;
    return {
      id: 'automation-list-calling',
      requests,
      async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        yield { type: 'message_start', messageId: `m${String(requests.length)}` };
        if (requests.length === 1) {
          yield* loadAutomation('load');
          return;
        }
        if (asked) {
          yield { type: 'text_delta', text: '好了' };
          yield { type: 'stop', reason: 'end_turn' };
          yield { type: 'usage', usage: USAGE };
          return;
        }
        asked = true;
        /*
         * **就是这一刻**：装配已经跑完（工具表都发给"模型"了），运行还没结束。
         * 产线上对应的是后台服务在一条会话开着的时候才起来。
         */
        const host = holder.host;
        if (host !== undefined) {
          await seedRunningState(host.process, host.userId);
        }
        yield { type: 'tool_call_start', callId: 'c1', name: 'automation_list' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
        yield { type: 'usage', usage: USAGE };
      },
    };
  }

  it('装配之后才出现的运行中心跳，这一轮的 automation_list 就已经读得到它', async () => {
    const holder: { host?: ToposHost } = {};
    const transport = transportStartingDaemonMidRun(holder);
    await withHost(
      async (host: ToposHost) => {
        holder.host = host;
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-probe', 'w1');
        await host.submit('s-probe', '把我的定时任务列出来', 'workspace-write');
        await new Promise<void>((resolve) => {
          const stop = host.onEnvelope((envelope) => {
            if (
              envelope.type === 'status' &&
              (envelope.phase === 'idle' || envelope.phase === 'error')
            ) {
              stop();
              resolve();
            }
          });
        });
      },
      {
        transport,
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );

    // 前提坐实：工具真的被调了一次，回执真的回到了模型面前。
    expect(transport.requests.length).toBeGreaterThan(2);
    const request = transport.requests.at(-1) as unknown as {
      readonly messages?: readonly {
        readonly content?: readonly {
          readonly kind?: string;
          readonly callId?: string;
          readonly output?: string;
        }[];
      }[];
    };
    const result = request.messages
      ?.flatMap((message) => message.content ?? [])
      .find((content) => content.kind === 'tool_result' && content.callId === 'c1');
    expect(result?.output?.split('\n')).toHaveLength(2);
  });
});
