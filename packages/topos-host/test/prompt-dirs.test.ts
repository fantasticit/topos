/**
 * **标志与提示词目录必须同进同出。**
 *
 * `promptContext.flags` 与 `promptDirs` 是两处独立的装配，而两边不一致的失败形态
 * **刚好相反，且只有一个是响的**：
 *
 *  - 目录加了、标志没声明 → `assemblePrompt` 对 `when: …` 抛 `UNKNOWN_FLAG`，
 *    整份系统提示词当场装不出来。跑一遍就知道。
 *  - **标志声明了、目录没加 → 一个字都不报**：那一节压根不在装配面里，模型手里有
 *    `work_create` / `subagent_start` / 黑板两件套，却从没被告知过怎么用。
 *
 * 后一条是变异检验当场逮到的：工作项 / 子代理 / 团队三块外置时，`run-wiring.ts` 声明了
 * 五个标志，而 `HOST_PROMPT_DIRS` 里三个目录一个都没加——**全仓 468 条一条都不红**。
 *
 * 判据因此落在**两份名单的交集**上：这个宿主声明的每一个标志，都要有一节真的装得进来。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_PLUGIN_MODULES } from '@topos/builtin-plugins';
import { createKernelPluginRegistry } from '@topos/core';
import { BUILTIN_PROMPTS_DIR } from '@topos/core';

import { HOST_PROMPT_DIRS } from '@/prompts.js';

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

describe('宿主装上的提示词目录覆盖它声明的每一个标志', () => {
  it('那几块能力的节都在装配面里——少一节不会报错，只会让模型没被告知', async () => {
    const registry = createKernelPluginRegistry();
    for (const definition of BUILTIN_PLUGIN_MODULES) {
      await definition.activate(
        registry.forPlugin(definition.manifest.id, undefined, { provenance: 'builtin' }),
      );
    }
    const dirs = [
      BUILTIN_PROMPTS_DIR,
      ...HOST_PROMPT_DIRS.map((one) => one.dir),
      ...registry.promptDirectories.map((one) => one.directory.dir),
    ];
    registry.dispose();
    const flags = new Set((await Promise.all(dirs.map(flagsUsedIn))).flat());

    /*
     * 逐个点名而不是"数量够多"：这份名单就是「这个宿主装了哪几块能力」的另一种写法，
     * 而漏掉的那一块正是不会报错的那一块。
     */
    for (const flag of [
      'work',
      'approval',
      'subagent',
      'team',
      'teamAdmin',
      'memory',
      'workflow',
      'artifacts',
      /*
       * 技能随 `@topos/plugin-skill` 外置。它比别的块多一处不响的失败：
       * 那一节还插值到 `{{skillCatalog}}`，标志与目录都对而变量漏递的话，
       * 那一节照常渲染、清单被兜底话顶掉。变量那一半由
       * `test/skill-wire.test.ts` 守着，这里守的是目录与标志。
       */
      'skills',
      /*
       * 定时任务随 `@topos/plugin-automation` 外置。它的失败形态与别的块同形，
       * 但代价更高一格：这一节是模型**唯一**会被告知"你建得了定时任务"的地方——
       * 那四件工具的名字看得出它们干什么，看不出"到点时没有人在场"这条约束，
       * 而模型的天然写法（"提醒我检查 CI"）在那个前提下每一次都是空转。
       */
      'automation',
      /*
       * **视觉与外观不在这份名单上，那不是漏了。** 那两个包一节提示词都不贡献，
       * 因此也没有标志——判据在各自的 `test/no-prompt-section.test.ts`。
       * 它们的能力由模型从工具表里自己发现：看见 `image_describe` / `theme_apply`
       * 就知道自己看得了图、改得动外观。
       */
    ]) {
      expect({ flag, present: flags.has(flag) }).toEqual({ flag, present: true });
    }
  });

  /**
   * **每个插件目录都要经它自己那个 `xPromptDir()` 进来**，不许手拼 `{ dir }`。
   *
   * 那个函数带着 `origin: { kind: 'plugin' }`；缺了它就按核心来源算，允许区间从
   * [50, 89] 松成 [0, 99]——插件的节于是插得到安全约束节**之前**，而
   * `40-safety.md` 里写着提示词注入的防线。没有任何一处会报错。
   */
  it('宿主自己那一份之外，每一项都带着 plugin 来源', async () => {
    const registry = createKernelPluginRegistry();
    for (const definition of BUILTIN_PLUGIN_MODULES) {
      await definition.activate(
        registry.forPlugin(definition.manifest.id, undefined, { provenance: 'builtin' }),
      );
    }
    const all = [...HOST_PROMPT_DIRS, ...registry.promptDirectories.map((one) => one.directory)];
    registry.dispose();
    const foreign = all.filter((one) => !one.dir.includes('topos-host'));

    // 防空头支票：确实有几个插件目录，否则下面那条恒真。
    expect(foreign.length).toBeGreaterThanOrEqual(8);
    expect(
      foreign.filter((one) => (one as { origin?: { kind?: string } }).origin?.kind !== 'plugin'),
    ).toEqual([]);
  });
});
