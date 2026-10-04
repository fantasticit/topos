/**
 * `Skill`：按名加载技能正文（design D5），并按需读这份技能自己的子文件。
 *
 * 未知名走**返回值**通道而不是异常通道。这不是风格问题：抛出去的异常会在循环里
 * 被裹成一句泛化的「工具失败」，模型看不到自己拼错了名字，也看不到有哪些名字可选，
 * 于是它只会用同一个错名字再试一次。
 *
 * ## 为什么子文件也得从这里读，而不是让 `Read` 去读
 *
 * 一份技能不只有 `SKILL.md`，正文会点名 `references/*.md`、`scripts/*.sh`。
 * 而技能目录**在可写边界之外**是刻意的（`<ws>/skills` 与 `<ws>/files` 平级），
 * 于是实测出来的形态是：正文读得到，子文件被 `Read` 顶回一句
 * 「解析后落在工作区根之外」——因为两者根本不是同一条路。正文走 `SkillSource`
 * 端口直达技能目录，子文件走 `guardReadPath` 拿 `policy.workspaceRoot` 当基准解析。
 *
 * 修法是**把子文件挪到与正文同一条路上**，不是把边界撕开：
 *
 *  - 三层来源里有两层（`<home>/skills`、包自带 `assets/skills`）压根不在工作区里，
 *    把 `<ws>/skills` 加进白名单只能治其中一层，另外两层照样读不到；
 *  - 这条路**只读**，且**只到这一份技能的目录为止**——不是「技能目录可写」，
 *    更不是「AGENT_HOME 可读」。越界判定复用 `scope/paths.ts` 那一份（先 realpath
 *    再词法比较），因此一条指向目录外的软链同样被拒。
 */
import path from 'node:path';

import { containsPath, resolveRealPath } from '@topos/core';

import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';

import { skillCatalogOf } from './catalog.js';
import type { SkillSource } from './ports.js';

const SCHEMA: ToolInputSchema = {
  properties: {
    file: {
      description:
        '可选：读这份技能目录里的某个子文件，路径相对于 SKILL_ROOT（如 references/x.md）。不给即返回技能正文。',
      type: 'string',
    },
    name: { description: '技能名。不给即返回可用技能的清单。', type: 'string' },
  },
  required: [],
  type: 'object',
};

export interface SkillToolOptions {
  readonly skills: SkillSource;
}

/**
 * 拼接技能目录与相对路径，**刻意不做归一化**。
 *
 * 不能用 `path.join`：它当场把 `..` 折叠掉，而那正是必须留到 realpath 之后才能做的事
 * （`scope/paths.ts` 开头那条不可动摇的规则）。
 */
function concatPreservingSegments(base: string, relative: string): string {
  return `${base}${path.sep}${relative}`;
}

/** 这份技能目录里有哪些文件，按相对路径给。给不出就空表——列不出来不该变成一次失败。 */
async function filesUnder(dir: string, context: ToolContext): Promise<readonly string[]> {
  try {
    const entries = await context.fs.listFiles(dir);
    return entries.map((entry) => path.relative(dir, entry.path)).sort();
  } catch {
    return [];
  }
}

/**
 * 读技能目录里的一个子文件。
 *
 * 越界一律 `invalid-input`（模型自己改得对），读不出来一律 `read-failed` 并**附上
 * 这份技能里到底有哪些文件**——与未知技能名那条同一个道理：只说"没有"，
 * 模型只会把同一个不存在的路径再拼一遍。
 */
async function readSkillFile(dir: string, file: string, context: ToolContext): Promise<ToolResult> {
  if (path.isAbsolute(file)) {
    return toolFailure('invalid-input', `file 是相对 SKILL_ROOT 的路径，不能是绝对路径：${file}`);
  }
  const root = resolveRealPath(dir, context.resolver);
  let target: string;
  try {
    target = resolveRealPath(concatPreservingSegments(root, file), context.resolver);
  } catch {
    return toolFailure('invalid-input', `file 解析不了：${file}`);
  }
  if (!containsPath(root, target)) {
    return toolFailure(
      'invalid-input',
      `file 解析后落在这份技能的目录之外，已拒绝：${file}。` +
        '这条路径只读得到这一份技能自己的文件。',
    );
  }
  try {
    return { ok: true, output: await context.fs.readFile(target) };
  } catch {
    const available = await filesUnder(root, context);
    const hint = available.length === 0 ? '' : `这份技能里有：${available.join('、')}。`;
    return toolFailure('read-failed', `读不到 ${file}。${hint}`);
  }
}

/**
 * 这个工具的名字。
 *
 * 单列一个常量而不是让每处写字面量：装配条件、提示词标志、专家白名单三处都要引它，
 * 而三处各抄一遍的漂移**不报错**——白名单里少写一个字母的结果是那个专家的子代理
 * 悄悄没有技能。
 */
export const SKILL_TOOL_NAME = 'Skill';

/**
 * 这一次调用是**问清单**还是**取正文**。
 *
 * 判的是 `name` 这个键**在不在**，不是它的值取不取得出字符串。两者差一个真实的形态：
 * `{ name: 7 }` 是模型自己填错了，它需要被告知；`{}` 是它在问"有什么可用"。
 * 合成一条的话，前者会得到一份它没要的清单，而那次填错永远不会被发现。
 */
function asksForCatalog(input: unknown): boolean {
  return typeof input !== 'object' || input === null || !Object.hasOwn(input, 'name');
}

export function createSkillTool(options: SkillToolOptions): Tool {
  return {
    description:
      '按名加载一份技能正文，作为完成当前任务的操作指引。**不给 name 即返回可用技能的清单**' +
      '（名字 + 各自的适用时机），系统提示词里没有这份清单。' +
      '正文里点到的子文件（references/、scripts/ 等）用同一个工具加 file 参数读——' +
      '技能目录在工作区之外，Read 读不到它们。',
    inputSchema: SCHEMA,
    kind: 'skill',
    name: SKILL_TOOL_NAME,
    uiPresentation: { title: '装载技能', tone: 'rose', icon: 'puzzle' },
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      /*
       * **清单模式排在最前面**：它是「技能清单从系统提示词里撤掉」之后模型发现技能的
       * 唯一入口。排在校验之后的话，`{}` 会先被那句「name 必须是非空字符串」顶回去，
       * 而模型手上就再也没有一条问得出"有什么"的路——那不是省下上下文，是把功能删了。
       */
      if (asksForCatalog(input)) {
        return { ok: true, output: await skillCatalogOf(options.skills) };
      }
      const name = stringField(input, 'name');
      if (name === undefined || name === '') {
        return toolFailure('invalid-input', 'name 给了就必须是非空字符串；不给即返回清单。');
      }

      const body = await options.skills.load(name);
      if (body === null) {
        const available = await options.skills.list();
        const hint =
          available.length === 0
            ? '当前没有已登记的技能。'
            : `可用的技能有：${available.join('、')}。`;
        return toolFailure('resource-not-found', `没有名为 ${name} 的技能。${hint}`);
      }

      /*
       * 技能正文原样返回，截断交给 `tools.post-execute` 上的溢出策略。
       *
       * **目录另起一行接在后面**，且只在来源给得出时才接：带 `scripts/` 的技能正文里
       * 写的是 `"$SKILL_ROOT/scripts/x.sh"`，而技能可能来自用户家目录、也可能来自内置
       * 资产，模型没有任何办法自己推出这个根。给不出目录时**一个字都不加**——凭空多一行
       * 会让"正文即所见"这件事出现例外，而那正是纯方法论技能的常态。
       */
      const dir = (await options.skills.dirOf?.(name)) ?? null;
      const file = stringField(input, 'file')?.trim();
      if (file !== undefined && file !== '') {
        if (dir === null) {
          // 这份技能压根不在盘上（内存来源、远端来源）。假装读到一个空文件最糟：
          // 模型会当作"这个文件是空的"接着往下推。
          return toolFailure(
            'read-failed',
            `技能 ${name} 没有磁盘目录，读不了子文件。它的全部内容就是刚才那份正文。`,
          );
        }
        return await readSkillFile(dir, file, context);
      }
      return { ok: true, output: dir === null ? body : `${body}\n\nSKILL_ROOT=${dir}\n` };
    },
  };
}
