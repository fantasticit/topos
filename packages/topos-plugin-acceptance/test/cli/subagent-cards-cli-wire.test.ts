/**
 * 子代理卡在**命令行这个组合根**上的生产 Wire（硬切 C5）：真实 catalog 激活子代理与工作项插件 →
 * `topos run` 真的派出一名子代理、子会话真的跑完 → 终端按 G2 通用规则把 owner 的两张键控卡各打一行
 * （命令行不认任何子代理词汇）；插件撤销后 `topos replay` 只读日志里封存的历史卡，照样打得出那一行。
 *
 * 失败原因的那一行由说明块规则（`callout`）守在 CLI 自己的用例里；这里守「组合根 → 插件 → 终端」
 * 与「撤销后回放」两段接线。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { replayCommand } from '@cli/commands/replay.js';

import { makeHome } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';
import { createOfficialPluginRuntimeFixture } from '../fixtures/cli-official-plugin-runtime.js';

const FIXED_TS = 1_700_000_000_000;
/** 随仓预制包里一位派得动的成员（两个组合根读同一批资产）。 */
const EXPERT = 'requirement-analyst';
const ASK = '找个人去查结算模块';
const TASK = '把结算模块读一遍，只回一句结论';
const CONCLUSION = '退款路径有一处重复扣款。';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 父会话第一轮派出去、之后收尾；子会话（只看得到任务说明）交回结论。按请求内容分流，不靠先后。 */
function createTransport(): ModelTransport {
  let dispatched = false;
  return {
    id: 'subagent-cards-cli',
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const text = JSON.stringify(request.messages);
      yield { type: 'message_start', messageId: `m${String(Math.random())}` };
      if (text.includes(TASK) && !text.includes(ASK)) {
        yield { type: 'text_delta', text: CONCLUSION };
        yield { type: 'stop', reason: 'end_turn' };
      } else if (!dispatched) {
        dispatched = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'subagent_start' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ expert: EXPERT, task: TASK }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '派出去了' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { out: (line: string) => out.push(line), err: (line: string) => err.push(line) },
  };
}

describe('命令行上的子代理卡', () => {
  it('实时两张卡各打一行；撤销插件后回放仍由封存的历史卡打出那一行', async () => {
    const temp = makeHome();
    homes.push(temp);
    const plugins = await createOfficialPluginRuntimeFixture(['subagent', 'work']);
    const live = capture();
    let code: number;
    try {
      code = await runCli(['run', ASK, '--session', 'sess-cards'], live.io, {
        env: temp.env(),
        now: () => FIXED_TS,
        connect: createInProcessConnector({
          modelTransport: createTransport(),
          now: () => FIXED_TS,
          pluginContributions: plugins.registry,
        }),
      });
    } finally {
      await plugins.revoke();
    }
    expect(code).toBe(0);

    // 开始一张（运行中）、收尾一张（已完成，摘要是结论首行）：同一个称呼开头，各一行。
    const cards = live.out.filter(
      (line) => line.includes(' · 运行中') || line.includes(' · 已完成'),
    );
    expect(cards.some((line) => line.includes(TASK) && line.includes('运行中'))).toBe(true);
    expect(cards.some((line) => line.includes(CONCLUSION) && line.includes('已完成'))).toBe(true);
    expect(live.out.join('\n')).not.toContain('不认识的事件');

    // 插件已撤销、回放不带任何插件目录：历史卡由封存描述符还原。
    const replayed = capture();
    expect(await replayCommand('sess-cards', { io: replayed.io, env: temp.env() })).toBe(0);
    const title = cards[0]?.split(' · ')[0] ?? '';
    expect(title).not.toBe('');
    expect(replayed.out.some((line) => line.includes(`${title} · 已完成`))).toBe(true);
    expect(replayed.out.join('\n')).not.toContain('不认识的事件');
  });
});
