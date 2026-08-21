/**
 * 提示词**变量**与提示词**节**必须同进同出——这条纪律的机检。
 *
 * ## 为什么它与标志那两道闸是同族问题
 *
 * 标志那边（`prompt-flag-parity.test.ts`）的两条失败路径，变量这边逐条都有对应物，
 * 而且**第二条更坏**：
 *
 *  1. **节里写了 `{{x}}` 却没人提供 `x`** → `renderTemplate` 抛 `MISSING_VAR`
 *     → 整份系统提示词装不出来。这条是**响的**，与标志那条 `UNKNOWN_FLAG` 同构。
 *  2. **块已经搬进插件，变量却留在 core 的闭集里** → core 那份产出的是兜底值
 *     （团队三样是**空串**）→ 现象是"装了插件，那一节渲染出来是一段没有团队名、
 *     没有团章、没有成员名单的通则"。
 *
 * 第 2 条比标志那条更坏的地方在于：标志压掉的结果是**整节消失**（对比两次
 * `system.prompt` 全文看得出来），变量压掉的结果是**那一节照常出现、内容被掏空**。
 * 而 `team-prompt.ts` 的文件头记着的正是这个形态的实测后果——「模型拿到了黑板与闸门，
 * 却不知道自己在哪个团队、要达成什么、能把活派给谁」。
 *
 * 于是这里照抄标志那两道闸的形状，一个字不另发明：
 *
 *  - **静态那一道**：`PROMPT_VAR_NAMES` 与 core 自己 `prompts/` 下用到的 `{{变量}}`
 *    必须**逐字相等**。少一个 = 路径 1，多一个 = 路径 2。
 *  - **运行那一道**：两份变量重名时 `assembleAgentPrompt` **当场拒绝**，
 *    判据是**名字**不是取值（理由与标志那条逐字相同）。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BUILTIN_PROMPTS_DIR,
  PROMPT_VAR_NAMES,
  assembleAgentPrompt,
  isCompositionError,
  promptFlagsOf,
  promptVarsOf,
} from '@/composition';
import { createNodePromptFileSystem } from '@/node/prompt-fs';
import { parsePromptSection } from '@/prompt';

/** 正文里的插值。与 `prompt/section.ts` 的 `VARIABLE` 同一份写法。 */
const VARIABLE = /\{\{[ \t]*([A-Za-z_][A-Za-z0-9_.]*)[ \t]*\}\}/g;

/** 一个 `prompts/` 目录（含子目录）里用到的全部变量名。 */
async function varsUsedIn(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await varsUsedIn(full)));
    } else if (entry.name.endsWith('.md')) {
      const text = await readFile(full, 'utf8');
      for (const match of text.matchAll(VARIABLE)) {
        found.push(match[1] as string);
      }
    }
  }
  return found;
}

describe('闸一（静态）：core 的变量闭集与 core 的提示词节逐字相等', () => {
  it('`PROMPT_VAR_NAMES` 恰好是 core 自己 prompts/ 下插值到的那些变量', async () => {
    const used = [...new Set(await varsUsedIn(BUILTIN_PROMPTS_DIR))].sort();

    /*
     * 扫描确实认出了东西：塌成空表会让下面那条断言变成空头支票。
     *
     * **门槛跟着闭集缩到 1**：团队三样（`teamName` / `teamCharter` / `teamMembers`）
     * 随 `@topos/plugin-team` 走了，`expertCatalog` 随 `@topos/plugin-subagent` 走了
     * （`66-subagent.md` 是它唯一的插值处），`skillCatalog` 随 `@topos/plugin-skill`
     * 走了。**core 自己只剩工作区根这一个。**
     *
     * 降到 1 不是放宽——这条断言从来只负责一件事：**扫描没有塌成空表**。
     * 真正的判据是下面那条 `toEqual`，它逐字比对闭集与实际插值处，
     * 少一个多一个都红。门槛跟着闭集走是对的，把它焊在 2 上反而会在
     * core 缩到最后一个变量时逼人放宽 `toEqual`——那才是放宽。
     */
    expect(used.length).toBeGreaterThanOrEqual(1);
    expect(used).toEqual([...PROMPT_VAR_NAMES].sort());
  });
});

describe('闸二（运行）：两份变量重名当场拒绝', () => {
  const core = [
    parsePromptSection(
      '/prompts/00-identity.md',
      '---\nid: identity\norder: 0\n---\n当前工作区根目录是 {{workspaceRoot}}。\n',
    ),
  ];

  function assembleWith(extraVars: Readonly<Record<string, string>>) {
    return assembleAgentPrompt({
      fs: createNodePromptFileSystem(),
      core,
      optionalDir: path.join(BUILTIN_PROMPTS_DIR, 'optional'),
      flags: promptFlagsOf({}),
      vars: promptVarsOf({ workspaceRoot: '/tmp/ws' }),
      extraVars,
    });
  }

  /**
   * **这一条就是那个"照常出现、内容被掏空"的形态**。
   *
   * 技能清单是 core 闭集里的成员，缺席时 `promptVarsOf` 给一句兜底。技能那一块哪天
   * 搬进插件而忘了把这个名字从闭集里删掉，插件递进来的真值会被核心那份兜底值压掉——
   * 而 `28-skills.md` 照样渲染，只是清单那一格写着"本次装配没有提供"。这道闸把它变响。
   *
   * 团队三样与 `expertCatalog` 正是照这条走完的：闭集里删名字、编译器逼着删产出、
   * 插件用 `promptContext.vars` 递真值。
   */
  it('插件递进来的变量与核心闭集重名时装配失败，并点出是哪个变量', async () => {
    await expect(assembleWith({ workspaceRoot: '/别处' })).rejects.toSatisfy(
      (error: unknown) =>
        isCompositionError(error, 'PROMPT_VAR_SHADOWED') && error.message.includes('workspaceRoot'),
    );
  });

  /**
   * **判据是"重名"，不是"值不一样"**（与标志那条逐字同源）。
   *
   * 递一个与核心恰好同值的变量同样被拒：核心那一侧的产出是活的（工作区根、清单、
   * 团章都随装配变），今天同值不代表下一次同值，而值一分岔就退回上面那个不响的形态。
   */
  it('同名同值也拒——这道闸看的是名字，不是这一次的取值', async () => {
    await expect(
      assembleWith({ workspaceRoot: promptVarsOf({ workspaceRoot: '/tmp/ws' }).workspaceRoot }),
    ).rejects.toSatisfy((error: unknown) => isCompositionError(error, 'PROMPT_VAR_SHADOWED'));
  });

  it('不重名的插件变量照常合进去，渲染出来的正文里是插件给的那个值', async () => {
    const section = parsePromptSection(
      '/prompts/60-plugin.md',
      '---\nid: plugin-section\norder: 60\n---\n流程库在 {{workflowRoot}}。\n',
    );
    const assembled = await assembleAgentPrompt({
      fs: createNodePromptFileSystem(),
      core: [...core, section],
      optionalDir: path.join(BUILTIN_PROMPTS_DIR, 'optional'),
      flags: promptFlagsOf({}),
      vars: promptVarsOf({ workspaceRoot: '/tmp/ws' }),
      extraVars: { workflowRoot: '/tmp/ws/flows' },
    });

    expect(assembled.text).toContain('/tmp/ws/flows');
  });
});

describe('唯一翻译处：`promptVarsOf`', () => {
  /*
   * **团队三样、专家清单与技能清单都搬走了**（`teamName` / `teamCharter` /
   * `teamMembers` / `expertCatalog` / `skillCatalog`）。
   *
   * 它们现在分别由 `@topos/plugin-team` / `-subagent` / `-skill` 翻译，经
   * `promptContext.vars` 递进来；各自那条判据（团章真的进了变量表、清单缺席时兜底
   * 说的是状态本身而不是一段空白）跟着搬进了各包，一字未改。
   *
   * 留在这里会是一条**恒假**的用例：闭集里已经没有那些名字，`promptVarsOf` 的返回
   * 类型里也没有——而闭集与产出必须同增同减，正是本文件那条编译期穷举守的东西。
   */

  /**
   * **闭集只剩 `workspaceRoot`，而它没有兜底、也不该有。**
   *
   * 它是 design §2 说的"全局只此一份事实"：编一个假的工作区根发给模型，比装配失败
   * 糟得多。这一条钉住的正是"产出与闭集逐字相等"——多一个键或少一个键都会红。
   */
  it('产出恰好是闭集里那些键，工作区根原样交出去', () => {
    const vars = promptVarsOf({ workspaceRoot: '/tmp/ws' });

    expect(Object.keys(vars).sort()).toEqual([...PROMPT_VAR_NAMES].sort());
    expect(vars.workspaceRoot).toBe('/tmp/ws');
  });
});
