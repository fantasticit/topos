/**
 * 知识库在**本宿主**上真的被装上了（`commands/runtime.ts` 这个组合根）。
 *
 * 这条守的是 Wire 那一步，不是 `@topos/plugin-wiki` 的实现。本仓的能力块一律是
 * 「不给配置即整块不装」，于是组合根一旦忘了拨，现象是**没有任何现象**——工具表里
 * 少一批，模型不会报错，它只会转头用 `Write` 往沙箱里随手放几个 md 文件，
 * 看上去还挺像回事。
 *
 * ## 两条断言，各守一处，缺一不可
 *
 *  1. **工具表**（`toolExtensions`）——「模型知道这批工具的存在」只有在模型请求里
 *     才看得见；
 *  2. **提示词标志**（`promptContext.flags`）——目录在 `openWorkspace` 那一刻无条件
 *     进了 `promptDirs`，标志漏了则 `assemblePrompt` 对 `when: …` 抛 `UNKNOWN_FLAG`，
 *     **整份系统提示词当场装不出来**、整次运行起不来。因此"这次运行跑完了、模型
 *     收到了请求"本身就是标志那一半的证据，不需要单独断言一个标志名；
 * 按 `wiki_` 前缀数而不是逐条点名工具全名：这里要证的是「那一块装上了没有」，
 * 把插件内部的命名钉成本宿主的合约是另一回事。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function runOnce(
  temp: TempHome,
  model: FakeModel,
  prompt: string,
  sessionId: string,
): Promise<void> {
  await runCli(['run', prompt, '--session', sessionId], SILENT, {
    env: temp.env(),
    now: () => FIXED_TS,
    connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
  });
}

describe('知识库在命令行宿主上真的装上了', () => {
  it('模型请求的工具表里有 wiki_ 那一批', async () => {
    const temp = home();
    const model = fakeModel([saysTurn('好')]);

    await runOnce(temp, model, '把这份资料收进知识库', 'sess-wiki-tools');

    const names = (model.requests[0]?.tools ?? []).map((one) => one.name);
    expect(names.filter((one) => one.startsWith('wiki_')).length).toBeGreaterThan(0);
  });

  /**
   * **这一轮真的跑到了模型请求那一步。**
   *
   * 看着像句废话，它不是：提示词目录无条件进 `promptDirs`，而标志漏了的话
   * `assemblePrompt` 当场抛，模型一个请求都收不到。这条因此就是"标志与目录同进同出"
   * 在本宿主上的判据——把它单独写出来，是为了让下一个人改坏标志时看得懂红的是什么。
   */
  it('系统提示词装得出来：目录进了，标志也声明了', async () => {
    const temp = home();
    const model = fakeModel([saysTurn('好')]);

    await runOnce(temp, model, '看一眼知识库', 'sess-wiki-prompt');

    /*
     * 装配抛了的话一个请求都不会有——这一句就是判据本身。数量而不是内容：
     * 那一节写了什么是插件的事，这里要证的只是"它装得出来"。
     */
    expect(model.requests).toHaveLength(1);
    expect((model.requests[0]?.messages ?? []).length).toBeGreaterThan(0);
  });
});
