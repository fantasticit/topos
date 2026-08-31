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
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { daemonHeartbeatPath, serializeHeartbeat } from '@topos/core/health';

import { automationSchedulerStatusOf } from '@topos/plugin-automation/node';
import { writeDisabledCapabilities } from '@/capability-state.js';
import { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const AUTOMATION_TOOLS = [
  'automation_create',
  'automation_list',
  'automation_update',
  'automation_delete',
];

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 模型这一轮真正**看见**的东西：工具表，以及系统提示词的原文。 */
async function seenByModel(
  disabled: readonly string[] = [],
): Promise<{ readonly tools: readonly string[]; readonly system: string }> {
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
    { transport },
  );
  const request = transport.requests[0];
  const system = (request?.messages ?? []).find(
    (message) => (message as { role?: string }).role === 'system',
  );
  return {
    tools: (request?.tools ?? []).map((tool) => tool.name),
    system: JSON.stringify(system ?? {}),
  };
}

describe('定时任务四件工具的接线', () => {
  it('四件都在模型的工具表里', async () => {
    const { tools } = await seenByModel();

    expect(AUTOMATION_TOOLS.filter((name) => !tools.includes(name))).toEqual([]);
  });

  it('那一节提示词与工具同进同出——两者少任何一样都不响', async () => {
    const { tools, system } = await seenByModel();

    expect({
      tools: tools.includes('automation_create'),
      section: system.includes('automation_create'),
    }).toEqual({ tools: true, section: true });
  });

  it('这一块关得掉：拨一下，四件工具与那一节提示词一起没有', async () => {
    const { tools, system } = await seenByModel(['automation']);

    expect({
      present: AUTOMATION_TOOLS.filter((name) => tools.includes(name)),
      section: system.includes('automation_create'),
    }).toEqual({ present: [], section: false });
  });
});

/**
 * **探针递的是一个每次现问的函数，不是装配那一刻取到的那个值。**
 *
 * 这条论证此前零覆盖。它说的是：探针在后台服务起来的那一刻才被挂到宿主上
 * （`main.ts` 的 `provideAutomationScheduler`），而工具贡献在**每一轮装配时**求值。
 * 当场取值的话，装配早于装探针的那些进程里，这一格会一直停在「本进程压根没有后台
 * 服务这东西」上——一句每次都说得出口、而且是假的坏消息，且**沿途一处都不报错**。
 *
 * 判据因此落在**装配之后、工具执行之前**装上探针这一刻：闭包看得见它，当场取值看不见。
 * 那个时刻本身是产线上真有的——模型的第一次应答就发生在装配之后。
 */
describe('后台服务那一格是每次现问的', () => {
  /** 只在这条用例里出现的记号：它出现在回执里，就说明那一格是工具执行时才去问的。 */
  const MARK = automationSchedulerStatusOf({
    state: 'running',
    reason: 'healthy',
    supervision: 'platform',
    lastScheduledEpochMs: 1,
    pid: process.pid,
  }).detail;

  function transportInstallingProbeMidRun(holder: { host?: ToposHost }): ModelTransport & {
    readonly requests: TransportRequest[];
  } {
    const requests: TransportRequest[] = [];
    let asked = false;
    return {
      id: 'automation-list-calling',
      requests,
      async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        yield { type: 'message_start', messageId: 'm1' };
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
          const at = Date.now();
          const beatPath = daemonHeartbeatPath(host.process.home);
          await mkdir(path.dirname(beatPath), { recursive: true });
          await writeFile(
            beatPath,
            serializeHeartbeat({
              version: 1,
              pid: process.pid,
              startedEpochMs: at,
              beatEpochMs: at,
              lastScheduledEpochMs: at,
              supervision: 'platform',
              beatIntervalMs: 5_000,
              scheduleIntervalMs: 30_000,
              lifecycle: 'running',
            }),
          );
        }
        yield { type: 'tool_call_start', callId: 'c1', name: 'automation_list' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
        yield { type: 'usage', usage: USAGE };
      },
    };
  }

  it('装配之后才装上的探针，这一轮的 automation_list 就已经问得到它', async () => {
    const holder: { host?: ToposHost } = {};
    const transport = transportInstallingProbeMidRun(holder);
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
      { transport },
    );

    // 前提坐实：工具真的被调了一次，回执真的回到了模型面前。
    expect(transport.requests.length).toBeGreaterThan(1);
    expect(JSON.stringify(transport.requests[1] ?? {})).toContain(MARK);
  });
});
