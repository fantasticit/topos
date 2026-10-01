/**
 * **标志与提示词目录必须同进同出**——命令行这一侧。
 *
 * 桌面宿主那边早就有一份同名同义的（`topos-host/test/prompt-dirs.test.ts`）；
 * 这个宿主此前一份都没有，于是它自己那张 `promptDirs` 表上**漏一个 `origin` 不会有
 * 任何一处说话**。两份而不是一份的理由是包边界：那份用例硬绑 `HOST_PROMPT_DIRS`，
 * 跨包去读别人的装配表本身就是违规。
 *
 * 两个方向的失败形态**刚好相反，而只有一个是响的**：
 *
 *  - 目录加了、标志没声明 → `assemblePrompt` 对 `when: …` 抛 `UNKNOWN_FLAG`，
 *    整份系统提示词当场装不出来。跑一遍就知道，`capability-wiring.test.ts` 里每一条
 *    真跑一轮的用例都会红。
 *  - **标志声明了、目录没加 → 一个字都不报**：那一节压根不在装配面里，模型手里有
 *    工具却从没被告知过怎么用。
 *
 * 判据落在**两份名单的交集**上：这个宿主装上的每一个目录，它里面用到的标志都要在
 * 这里点得出名。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR } from '@topos/core';

import { CLI_PLUGIN_PROMPT_DIRS } from '@/commands/runtime-scopes.js';

/** frontmatter 里的 `when`，去掉取反前缀——取反用的仍然是同一个标志名。 */
const WHEN = /^when[ \t]*:[ \t]*!?([A-Za-z_][A-Za-z0-9_.]*)[ \t]*$/m;

/** 一个 `prompts/` 目录（含子目录）里用到的全部标志名。 */
async function flagsUsedIn(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await flagsUsedIn(full)));
    } else if (entry.name.endsWith('.md')) {
      const flag = WHEN.exec(await readFile(full, 'utf8'))?.[1];
      if (flag !== undefined) {
        found.push(flag);
      }
    }
  }
  return found;
}

describe('命令行装上的提示词目录覆盖它声明的每一个标志', () => {
  it('那几块能力的节都在装配面里——少一节不会报错，只会让模型没被告知', async () => {
    const dirs = [BUILTIN_PROMPTS_DIR, ...CLI_PLUGIN_PROMPT_DIRS.map((one) => one.dir)];
    const flags = new Set((await Promise.all(dirs.map(flagsUsedIn))).flat());

    /*
     * 逐个点名而不是"数量够多"：这份名单就是「这个宿主装了哪几块能力」的另一种
     * 写法，而漏掉的那一块正是不会报错的那一块。
     *
     * **`automation` 在这份名单上，尽管它那个标志今天恒假**（`pluginWiringOf`）。
     * 两件事：目录在不在是这条用例的判据，标志取什么值不是。命令行那一支的工具
     * 落地时（tasks §8）改的只是那个值，这里一个字都不用动。
     */
    for (const flag of [
      'subagent',
      'teamLeader',
      'teamMember',
      'memory',
      'workflow',
      'artifacts',
      'skills',
      'automation',
    ]) {
      expect({ flag, present: flags.has(flag) }).toEqual({ flag, present: true });
    }
    expect([...flags].filter((flag) => flag === 'work' || flag === 'approval')).toEqual([]);
  });

  /**
   * **每个插件目录都要经它自己那个 `xPromptDir()` 进来**，不许手拼 `{ dir }`。
   *
   * 那个函数带着 `origin: { kind: 'plugin' }`；缺了它就按核心来源算，允许区间从
   * [50, 89] 松成 [0, 99]——插件的节于是插得到安全约束节**之前**，而 `40-safety.md`
   * 里写着提示词注入的防线。**没有任何一处会报错。**
   */
  it('每一项都带着 plugin 来源，一个都不许落回核心来源', () => {
    // 防空头支票：表塌成空的时候下面那条会恒真。
    expect(CLI_PLUGIN_PROMPT_DIRS.length).toBeGreaterThanOrEqual(8);
    expect(
      CLI_PLUGIN_PROMPT_DIRS.filter(
        (one) => (one as { origin?: { kind?: string } }).origin?.kind !== 'plugin',
      ),
    ).toEqual([]);
  });
});
