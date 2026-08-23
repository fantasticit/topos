/**
 * 新工作区的**预制样例**：一个只读专家、一个可写专家、一条流程、一个团队。
 *
 * 存在的理由很直接：这几块能力**装上了也用不起来**。子代理要一份专家配置回答
 * "以什么身份去干"，`workflow_start` 要 `<ws>/workflows/` 下真有模板，团队要
 * `<ws>/teams/<名>/TEAM.md`。目录布局早就留好了，而里面一个文件都没有——
 * 于是模型第一次调 `subagent_start` 得到的是"没有这个专家"，用户看到的是
 * "这功能好像坏了"。
 *
 * 三条纪律：
 *
 *  1. **不覆盖已有文件。** 用户改过的样例就是他的东西了，重跑一次 `init`
 *     不该把它抹回去。判据是文件在不在，不是内容像不像。
 *  2. **样例必须真的解析得过。** 铺一份 core 读不出来的样例比不铺更糟：
 *     用户会以为是运行时坏了。`test/commands/scaffold.test.ts` 用真正的
 *     `parseTeamConfig` / `parseWorkflowTemplate` / `parseExpertConfig` 验它们。
 *  3. **领域无关。** 这些文件会被当成模板抄改，带进任何业务词汇都会被抄进去。
 *
 * ## 为什么这里直接用 `node:fs` 而不是 `DocStore`
 *
 * 因为第 1 条纪律。`writeFile(..., { flag: 'wx' })` 把"文件在不在"与"写下去"合成
 * **一次系统调用**；`DocStore` 只有 `exists` + `write`，两步之间开着一个窗口，
 * 而这些文件正是用户会在编辑器里改的东西。同一批文件读那一路走 `runtime.docs`
 * （`asset.ts`），两边指向同一个绝对路径——读写走不同的门，但门后是同一份字节。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';

/** 只读的审查者：**工具白名单里一个写入类都没有**，这正是它的价值。 */
const REVIEWER = {
  name: 'reviewer',
  description: '只读地看一遍并给出结论；不改任何文件。',
  tools: ['Read', 'Glob', 'Grep'],
  /*
   * **`Skill` 在可选栏里**，与 core 自带的八个专家同一条理由：它随
   * `@topos/plugin-skill` 出了包，"没注册"因此有两种原因——这台部署没装那个插件，
   * 或者这一行是个错字。写在硬要求栏里的话，一台没装技能的机器上这份样例专家
   * **整体起不来**，而那正是脚手架最不该给用户的第一印象。
   */
  optionalTools: ['Skill'],
  mode: 'read-only',
};

/** 可写的执行者。写入仍受工作区边界约束，且实例化时照样走审批。 */
const BUILDER = {
  name: 'builder',
  description: '按给定的说明改文件、跑命令，做完给出结论。',
  /*
   * command-tool-name: 非数据用法
   *
   * 命令工具只写**一个规范拼法**。它在 Windows 上叫 `PowerShell`（D-W1），但
   * `resolveExpertConfig` 会把两种拼法对到本次注册的那一个——专家配置是可移植数据，
   * 一份文件要能跨平台用。两个都写反而会在映射之后变成同一个名字两遍。
   */
  tools: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'],
  // 同上：装了才有的东西写在可选栏，没装也起得来。
  optionalTools: ['Skill'],
  mode: 'workspace-write',
};

/**
 * 一条能直接跑的流程。
 *
 * `[必经]` 是**词法标记**：正文里写"这一步很重要"不产生任何约束，
 * 只有方括号里的那个词算数。样例里留一个，是为了让抄改的人看见它长什么样。
 */
const WORKFLOW = `---
description: 先看清楚再动手的三步走
whenToUse: 面对一个不熟悉的改动，且做错的代价高于多花一步的时候
---

## 摸清现状 [必经]

先把相关的东西读一遍，弄清它现在是怎么工作的。没读完不要往下走——这一步是必经的，跳过它的返工比省下的时间贵。

## 动手改

一次只推进一步，每步都要能独立验证。

## 自查

用工具确认结果确实如此，再说做完了。
`;

/**
 * 一个两人团队。**成员的专家必须真的存在**，否则装配时就会被拒——
 * 那条校验是刻意的：召集出来的团队少一个人，少的那个人负责的活会安静地没人干。
 */
const TEAM = `---
name: demo
description: 一个用来试手的两人团队
leader: reviewer
---

## 团章

目标：把交给这个团队的事做完，并说清楚做到了什么程度。
验收标准：每个成员都给出结论，且没有留下未了结的阻断项。

## 成员

- 审查: reviewer
- 执行: builder [可写]
`;

/** 铺一份，且**只在文件不存在时写**。返回真正写下去的相对路径。 */
async function put(file: string, contents: string, written: string[], root: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  try {
    // `wx` 即"不存在才创建"：用它把判断与写入合成一次系统调用，
    // 免得"先查再写"之间被另一个进程插进来。
    await writeFile(file, contents, { encoding: 'utf8', flag: 'wx' });
    written.push(path.relative(root, file));
  } catch (error) {
    // 已经存在就跳过——那是用户的东西了。其余失败照抛：铺不下去要让人知道。
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
  }
}

/**
 * 给一个工作区铺样例。**幂等**：跑第二次什么都不会变。
 *
 * 返回这次真正新建的文件清单，供命令层如实告诉用户铺了什么——
 * 一句"已就绪"而不说铺了哪些文件，用户下一步照样不知道去哪儿找。
 */
export async function scaffoldWorkspace(workspace: WorkspaceContext): Promise<readonly string[]> {
  const paths = workspace.scope.paths;
  const written: string[] = [];
  const root = paths.dir;

  for (const expert of [REVIEWER, BUILDER]) {
    await put(
      path.join(paths.experts, `${expert.name}.json`),
      `${JSON.stringify(expert, null, 2)}\n`,
      written,
      root,
    );
  }
  await put(path.join(paths.workflows, 'look-first.md'), WORKFLOW, written, root);
  await put(path.join(paths.teams, 'demo', 'TEAM.md'), TEAM, written, root);
  return written;
}
