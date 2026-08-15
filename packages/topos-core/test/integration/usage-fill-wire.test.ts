import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createOpenAITransport, type UsageObservation } from '@/model/index';
import { isSuccessfulRun, type AgentEvent } from '@/protocol/events';

import { userInput } from '../loop/support';
import { chunkOf, fakeFetch, usageChunkOf, wireUsage } from '../model/openai/support';
import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

/**
 * **开箱即用的那一句话**（本次缺陷的验收证据）。
 *
 * 现场是这样的：用户配好三个环境变量，第一句「你好」模型答完了，整轮却死在记账上——
 * `端点回传的用量不完整或不合法（cacheWriteTokens）`。那个端点不回传缓存写入量，
 * 而当时的规矩是「没预先声明就抛错」。死因与用户要做的事毫无关系。
 *
 * 所以这里刻意**什么都不声明**（`fillUsage` 一项都不传，等同默认配置），用一个真的
 * 不回传 `cache_write_tokens` 的端点替身跑**完整一轮**（经组合根 + 真 SDK 解析），
 * 断言三件事：
 *
 *  1. 整轮**正常收尾**，不再以错误终止；
 *  2. 补零清单**恰好**是那一项——「端点不支持」与「这次真是 0」仍然分得开；
 *  3. 提醒**只发一次**，哪怕这一轮请求了两次模型。
 */
let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 该端点的真实形态：三项都给，`prompt_tokens_details` 里**没有** `cache_write_tokens`。 */
function usageWithoutCacheWrite(completion: number): Record<string, unknown> {
  return wireUsage({ prompt: 100, completion, cached: 30 });
}

/** 第一次请求：模型发起一次工具调用。第二次：拿到结果后收尾。 */
function endpointScript(): readonly { readonly chunks: readonly unknown[] }[] {
  return [
    {
      chunks: [
        chunkOf({ role: 'assistant', content: '' }),
        chunkOf({
          tool_calls: [
            {
              index: 0,
              id: 'call_read_1',
              type: 'function',
              function: { name: 'Read', arguments: '{"path":"notes.md"}' },
            },
          ],
        }),
        chunkOf({}, { finishReason: 'tool_calls' }),
        usageChunkOf(usageWithoutCacheWrite(12)),
      ],
    },
    {
      chunks: [
        chunkOf({ content: '读到了。' }),
        chunkOf({}, { finishReason: 'stop' }),
        usageChunkOf(usageWithoutCacheWrite(7)),
      ],
    },
  ];
}

function noticesOf(events: readonly AgentEvent[], code: string): readonly string[] {
  return events
    .filter((event): event is Extract<AgentEvent, { type: 'notice' }> => event.type === 'notice')
    .filter((event) => event.code === code)
    .map((event) => event.message);
}

describe('端到端：端点不回传缓存写入量，整轮照样跑完（默认配置）', () => {
  it('一句话跑完两次模型请求、终态 ok，补零清单恰为那一项，提醒只发一次', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    fs.writeFileSync(path.join(fixture.workspaceRoot, 'notes.md'), '工作区里的原始内容', 'utf8');
    const observed: UsageObservation[] = [];
    const transport = createOpenAITransport({
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'not-a-real-key',
      // **一个字都不声明**：这正是用户配好端点后的默认状态。
      fetch: fakeFetch(endpointScript()) as unknown as typeof fetch,
      onUsage: (observation) => observed.push(observation),
    });

    const result = await fixture.agent({ transport }).start({ input: userInput('你好') });

    // ① 从前这里是 `error` + MODEL_USAGE_MISSING：模型答完了，整轮死在记账上。
    expect(result.status).toBe('ok');
    expect(isSuccessfulRun(result.status)).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.steps).toBe(2);
    expect(result.toolOutcomes[0]?.status).toBe('ok');

    // ② 补零清单**恰好**是端点没给的那一项。缓存读取量端点给了（30），因此不在其列——
    // 「这个端点不支持」与「这次真是 0」的区别全靠这份清单。
    expect(observed).toHaveLength(2);
    for (const observation of observed) {
      expect(observation.filled).toEqual(['cacheWriteTokens']);
      expect(observation.usage.cacheReadTokens).toBe(30);
      expect(observation.usage.cacheWriteTokens).toBe(0);
    }
    // 两次请求的用量都进了账：补零不等于不记账。
    expect(result.usage.cacheReadTokens).toBe(60);
    expect(result.usage.outputTokens).toBe(19);

    // ③ 提醒只发一次，且点名了是哪一项——两次模型请求，一条提醒。
    const notices = noticesOf(fixture.events, 'MODEL_USAGE_FILLED');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('cacheWriteTokens');
    expect(notices[0]).not.toContain('cacheReadTokens');
  });

  it('同一个传输层的下一轮运行不再重复提醒——一个端点只说一次', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const observed: UsageObservation[] = [];
    const transport = createOpenAITransport({
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'not-a-real-key',
      fetch: fakeFetch([
        {
          chunks: [
            chunkOf({ content: '好' }),
            chunkOf({}, { finishReason: 'stop' }),
            usageChunkOf(usageWithoutCacheWrite(3)),
          ],
        },
      ]) as unknown as typeof fetch,
      onUsage: (observation) => observed.push(observation),
    });

    const agent = fixture.agent({ transport });
    await agent.start({ input: userInput('第一句') });
    const before = noticesOf(fixture.events, 'MODEL_USAGE_FILLED').length;
    await agent.start({ input: userInput('第二句') });

    expect(before).toBe(1);
    // 第二轮照样补零（清单如实），但一句重复的提醒都没有。
    expect(observed.map((observation) => observation.filled)).toEqual([
      ['cacheWriteTokens'],
      ['cacheWriteTokens'],
    ]);
    expect(noticesOf(fixture.events, 'MODEL_USAGE_FILLED')).toHaveLength(1);
  });
});
