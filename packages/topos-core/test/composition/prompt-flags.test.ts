import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { PROMPT_FLAG_NAMES, promptFlagsOf } from '@/composition';
import { assemblePrompt, parsePromptSection, PromptError } from '@/prompt';

/**
 * 组合根把「装了哪些能力」翻译成装配标志。这是 `when` 能动起来的唯一前提：
 * 少声明一个，引用它的那一节整节抛 `UNKNOWN_FLAG`。
 */
describe('组合根：提示词装配标志', () => {
  it('产出覆盖全集的 flags：逐个存在，装了的为真、没装的为假', () => {
    const flags = promptFlagsOf({});

    expect(Object.keys(flags).sort()).toEqual([...PROMPT_FLAG_NAMES].sort());
  });

  /*
   * **「装了记忆，记忆那一节才装得上」这条搬走了。**
   *
   * 记忆此前根本不在这张表里：工具装上了、描述也写清楚了，而系统提示词从头到尾
   * 没提过"你有记忆"，于是"记住我叫小明"得到的是一次 `Write`——实测撞到的形态。
   * 那条教训现在守在 `@topos/plugin-memory` 的 `MEMORY_PROMPT_FLAG` 上：能力块
   * 搬走之后 `promptFlagsOf` 不再认识 `memory`，标志由插件经 `promptContext.flags` 递。
   *
   * **留在这里会变成一条恒假的用例**（`promptFlagsOf({memory:{}})` 里没有那个键），
   * 而恒假的用例比没有用例更糟——它看着像在守，实际什么都不守。
   */

  /*
   * **工作项 / 审批 / 子代理 / 团队那几条也搬走了**，与记忆同一条理由。
   *
   * 它们现在分别由 `@topos/plugin-work`（`WORK_PROMPT_FLAG` / `APPROVAL_PROMPT_FLAG`）、
   * `-subagent`（`subagentPromptFlags`）、`-team`（`teamPromptFlags`）翻译，经
   * `promptContext.flags` 递进来。留在这里的用例会变成恒假——`promptFlagsOf({team: …})`
   * 里根本没有那个键，而恒假的用例比没有用例更糟：它看着像在守，实际什么都不守。
   *
   * 这张表现在**只剩两行**，而它们正是 core 自己 `prompts/` 下仅有的两个带 `when` 的节
   * （`28-skills.md` / `32-artifacts.md`）。「闭集 == core 自己用到的那些」由本文件
   * 最后那条静态闸钉着。
   */

  it('未声明的标志让装配失败，错误指出是哪一节引用了哪个标志', () => {
    const section = parsePromptSection(
      '/prompts/99-typo.md',
      '---\nid: typo\norder: 91\nwhen: toolz\n---\n不该出现。\n',
    );

    try {
      assemblePrompt([section], { flags: promptFlagsOf({}) });
      expect.fail('应当抛 UNKNOWN_FLAG');
    } catch (error) {
      expect(error).toBeInstanceOf(PromptError);
      expect((error as PromptError).code).toBe('UNKNOWN_FLAG');
      expect((error as PromptError).details).toMatchObject({
        flag: 'toolz',
        source: '/prompts/99-typo.md',
      });
    }
  });

  it('能力 → 标志的翻译只有一处：src/composition 里不许有第二份重算', async () => {
    const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const compositionDir = path.join(packageRoot, 'src', 'composition');
    const names = (await readdir(compositionDir)).filter((name) => name.endsWith('.ts'));
    const definers: string[] = [];

    for (const name of names) {
      const source = await readFile(path.join(compositionDir, name), 'utf8');
      if (/export function promptFlagsOf\(/.test(source)) {
        definers.push(name);
      }
    }

    expect(definers).toEqual(['prompt-flags.ts']);
  });
});
