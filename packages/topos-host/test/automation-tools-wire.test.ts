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
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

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
