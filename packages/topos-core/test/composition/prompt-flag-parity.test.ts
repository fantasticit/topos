/**
 * 提示词**标志**与提示词**节**必须同进同出——这条纪律的机检。
 *
 * ## 它挡的两件事，一件响一件不响
 *
 * `assembleAgentPrompt` 把两份标志合成一份：`{ ...extraFlags, ...flags }`，
 * **核心标志排在后面，因此核心说了算**。于是有两条反向的失败路径：
 *
 *  1. **加了 `promptDirs` 却忘了声明标志** → `when` 引用未声明的标志 → `UNKNOWN_FLAG`
 *     → **整份系统提示词装不出来**。这条是响的，一次运行当场起不来，跑一遍就知道。
 *  2. **块已经搬走，标志却留在 `PROMPT_FLAG_NAMES` 里** → 核心那份判定恒为假，
 *     并且**压掉**插件递进来的那个真值 → 现象是"装了插件，那一节永远不出现"，
 *     **零报错、无机检**。这条才是要害：它没有任何现象，只有对比两次运行的
 *     `system.prompt` 全文才看得出来。
 *
 * 本文件给这两条各配一道闸：
 *
 *  - **静态那一道**：`PROMPT_FLAG_NAMES` 与 core 自己 `prompts/` 下用到的 `when`
 *    标志必须**逐字相等**。少一个 = 路径 1，多一个 = 路径 2。这一道不必起运行、
 *    不必装任何插件，改错的当下就红。
 *  - **运行那一道**：两份标志重名时 `assembleAgentPrompt` **当场拒绝**。
 *    把路径 2 从"静悄悄少一节"变成"装配失败"，因为静悄悄那一版没人查得出来。
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BUILTIN_PROMPTS_DIR,
  PROMPT_FLAG_NAMES,
  assembleAgentPrompt,
  isCompositionError,
  promptFlagsOf,
  promptVarsOf,
} from '@/composition';
import { createNodePromptFileSystem } from '@/node/prompt-fs';
import { parsePromptSection } from '@/prompt';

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

describe('闸一（静态）：core 的标志闭集与 core 的提示词节逐字相等', () => {
  /**
   * **两边一度都空了，现在两边各有一个 `readOnly`。**
   *
   * 九块能力（工作项 / 审批 / 流程 / 记忆 / 压缩 / 子代理 / 团队 / 产物 / 技能）
   * 都跟着自己的实现搬进插件包了；`readOnly`（`41-mode.md`）是收缩到底之后
   * **长回来的第一个**，而它长在 core 是对的——沙箱模式不是任何能力块的概念，
   * 是运行本身的属性。判据一个字没改，只是右边不再是空集。
   */
  it('`PROMPT_FLAG_NAMES` 恰好是 core 自己 prompts/ 下用到的那些标志', async () => {
    const used = [...new Set(await flagsUsedIn(BUILTIN_PROMPTS_DIR))].sort();

    expect(used).toEqual([...PROMPT_FLAG_NAMES].sort());
  });

  /**
   * **防空头支票：扫描器本身必须还认得出 `when`。**
   *
   * 上面那条一度是"空 == 空"，那时扫描器塌成"永远返回空表"也照样绿。现在两边各有
   * 一个名字，这条已经不再是纯粹的空头支票；留着它是因为判据没变——扫描器要是哪天
   * 塌了（正则写坏、递归漏了子目录、后缀判断改错），而那时 core 真的长回一个带 `when`
   * 的节也不会有人发现。所以这里喂一份**已知带标志**的目录进去，断言它数得出来。
   */
  it('扫描器认得出 when：喂一份带标志的目录，它数得出那个名字', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'topos-flag-scan-'));
    try {
      await mkdir(path.join(dir, 'nested'), { recursive: true });
      await writeFile(
        path.join(dir, 'nested', '60-plugin.md'),
        '---\nid: p\norder: 60\nwhen: someFlag\n---\n正文\n',
        'utf8',
      );

      expect(await flagsUsedIn(dir)).toEqual(['someFlag']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('闸二（运行）：两份标志重名当场拒绝', () => {
  const core = [
    parsePromptSection(
      '/prompts/00-identity.md',
      '---\nid: identity\norder: 0\n---\n运行时事实。\n',
    ),
  ];

  /** 装一次，`extraFlags` 由调用方给。核心那份一律来自 `promptFlagsOf`。 */
  function assembleWith(extraFlags: Readonly<Record<string, boolean>>) {
    return assembleAgentPrompt({
      fs: createNodePromptFileSystem(),
      core,
      optionalDir: path.join(BUILTIN_PROMPTS_DIR, 'optional'),
      flags: promptFlagsOf({}),
      vars: promptVarsOf({ workspaceRoot: '/tmp/ws' }),
      extraFlags,
    });
  }

  /**
   * **核心闭集空了，于是这道闸今天在生产里一次都不会响**——如实记，别当没发生。
   *
   * 它读的是 `options.flags` 上真有哪些键，而 `promptFlagsOf` 现在交出的是 `{}`：
   * core 自己一个标志都没有，也就没有任何东西可被压掉。机制留着的理由是
   * **core 哪天又长出一个带 `when` 的节，那一天它必须立刻在岗**——而"那一天"
   * 恰恰是最容易忘的时候。
   *
   * 因此这两条用例造出那一天的形态：手拼一份**带键的核心标志**（正是未来
   * `promptFlagsOf` 会交出的东西），再让调用方递一个同名的进来。
   */
  const FUTURE_CORE_FLAG = 'someCoreFlag';

  /** 未来某个 core 自带节的标志。闭集空着，因此这里只能手拼一份。 */
  function assembleWithCoreFlag(coreValue: boolean, extraFlags: Readonly<Record<string, boolean>>) {
    return assembleAgentPrompt({
      fs: createNodePromptFileSystem(),
      core,
      optionalDir: path.join(BUILTIN_PROMPTS_DIR, 'optional'),
      flags: { [FUTURE_CORE_FLAG]: coreValue } as unknown as ReturnType<typeof promptFlagsOf>,
      vars: promptVarsOf({ workspaceRoot: '/tmp/ws' }),
      extraFlags,
    });
  }

  /**
   * **这一条就是那个不响的 bug**。
   *
   * 一个插件（或一个搬到一半的能力块）递一个**与核心相反**的取值进来时，
   * `{ ...extraFlags, ...flags }` 让核心那份赢——从前的结果是装配照常成功、
   * 那一节按核心的判定出现或消失，插件说的话被吃掉。现在它必须失败，
   * 并且**错误里要点出是哪个标志**，否则排障还是得靠对比两份提示词全文。
   */
  it('插件递进来的标志与核心闭集重名且取值相反时装配失败，并点出是哪个标志', async () => {
    await expect(assembleWithCoreFlag(true, { [FUTURE_CORE_FLAG]: false })).rejects.toSatisfy(
      (error: unknown) =>
        isCompositionError(error, 'PROMPT_FLAG_SHADOWED') &&
        error.message.includes(FUTURE_CORE_FLAG),
    );
  });

  it('不重名的插件标志照常合进去，那一节真的装得上', async () => {
    const section = parsePromptSection(
      '/prompts/60-plugin.md',
      '---\nid: plugin-section\norder: 60\nwhen: pluginFlag\n---\n插件说的话。\n',
    );
    const assembled = await assembleAgentPrompt({
      fs: createNodePromptFileSystem(),
      core: [...core, section],
      optionalDir: path.join(BUILTIN_PROMPTS_DIR, 'optional'),
      flags: promptFlagsOf({}),
      vars: promptVarsOf({ workspaceRoot: '/tmp/ws' }),
      extraFlags: { pluginFlag: true },
    });

    expect(assembled.sections.map((one) => one.id)).toEqual(['identity', 'plugin-section']);
  });

  /**
   * **判据是"重名"，不是"值不一样"。**
   *
   * 递一个与核心恰好同值的标志同样被拒：那时它确实没造成可见差异，但它**下一次**
   * 就会——核心那一侧的判定条件随时会变（`promptFlagsOf` 里每一行都是活的），
   * 而值一分岔就退回那个不响的形态。只在值不同时才拒，等于让这道闸的生效时机
   * 取决于一次运行的具体配置。
   */
  it('同名同值也拒——这道闸看的是名字，不是这一次的取值', async () => {
    await expect(assembleWithCoreFlag(true, { [FUTURE_CORE_FLAG]: true })).rejects.toSatisfy(
      (error: unknown) => isCompositionError(error, 'PROMPT_FLAG_SHADOWED'),
    );
  });

  /**
   * **今天的实况**：核心闭集只有 `readOnly` 一个，插件递别的名字进来都不重名，
   * 因此照常装得上。这一条不是重复上面那条"不重名照常合进去"——它钉的是
   * **一个非空的闭集也没有把这条路堵死**。
   */
  it('核心闭集非空时，不重名的插件标志一个都不会被压掉', async () => {
    expect(Object.keys(promptFlagsOf({}))).toEqual(['readOnly']);
    const assembled = await assembleWith({ pluginOnlyFlag: true });

    expect(assembled.sections.map((one) => one.id)).toEqual(['identity']);
  });

  /**
   * **闸二今天在生产里真的响得起来了。**
   *
   * 从前核心闭集是空的，这道闸一次都轮不到它说话，上面那两条只能手拼一个未来的
   * 标志名来造出那一天的形态。现在 `readOnly` 是真的在闭集里——插件递一个同名的
   * 进来必须当场被拒，而不是被核心那份静静压掉。
   */
  it('插件递 readOnly 进来当场被拒——这道闸不再只是备着', async () => {
    await expect(assembleWith({ readOnly: true })).rejects.toSatisfy(
      (error: unknown) =>
        isCompositionError(error, 'PROMPT_FLAG_SHADOWED') && error.message.includes('readOnly'),
    );
  });
});
