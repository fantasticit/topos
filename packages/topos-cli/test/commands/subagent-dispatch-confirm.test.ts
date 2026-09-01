/**
 * **非交互模式下派子代理照常成功。**
 *
 * ## 这条守的是什么
 *
 * 本包把提问应答通道递给了子代理面（`runtime-capabilities.ts` → `pluginWiringOf`），
 * 于是 `subagent_start` 在派人之前会问用户一句。而 `topos run` 这条路**没有界面**：
 * `commands/drive.ts` 里 `onPrompt` 缺席那条分支如实回 `unavailable`——**「没有可用的
 * 应答通道」不是「用户拒绝」**（协议 `requests.ts` 上的原话）。
 *
 * 把两者混同的后果非常具体且完全静默：脚本里、CI 里、管道对面每一次 `subagent_start`
 * 都会以「用户没有同意」失败，而这台机器上从头到尾没有过一个用户。判据因此落在
 * **工具返回值的 `isError`** 上，而不是"有没有弹过窗"——后者在这条路上恒为否。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
/** 随仓预制包 `product-strategy-team` 的一位成员：两个组合根读同一批资产，因此派得动。 */
const EXPERT = 'requirement-analyst';

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 这一轮里 `subagent_start` 那次调用的返回值。找不到即返回 `undefined`。 */
function dispatchResultOf(
  requests: readonly { readonly messages: readonly unknown[] }[],
): { readonly isError?: boolean; readonly output?: string } | undefined {
  for (const request of requests) {
    for (const message of request.messages) {
      const parts = (message as { content?: readonly unknown[] }).content ?? [];
      for (const part of parts) {
        const one = part as { kind?: string; callId?: string; isError?: boolean; output?: string };
        if (one.kind === 'tool_result' && one.callId === 'c1') {
          return one;
        }
      }
    }
  }
  return undefined;
}

describe('命令行没有可用的应答通道时', () => {
  it('subagent_start 照常派得出去，不会被当成"用户拒绝"', async () => {
    const temp = makeHome();
    homes.push(temp);
    const model = fakeModel([
      callsToolTurn('c1', 'subagent_start', { expert: EXPERT, task: '把 A 模块读一遍' }),
      saysTurn('好'),
    ]);

    await runCli(['run', '找个人去查', '--session', 'sess-dispatch'], SILENT, {
      env: temp.env(),
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
    });

    const settled = dispatchResultOf(model.requests);
    // 先证明那次调用真的回来过：找不到的话下面那条会对着 `undefined` 成立。
    expect(settled).not.toBe(undefined);
    expect(settled?.isError).toBe(false);
  });
});
