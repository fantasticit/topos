/**
 * `topos skill list|add|remove`：把技能装进 `<ws>/skills/<名>/SKILL.md`。
 *
 * ## 装的那一步不在这里
 *
 * 实现住在 `@topos/plugin-skill`（`installSkills`），因为它有**两个**消费者：
 * 本命令，与两个宿主给模型的 `skill_install` 工具。此前它只长在这个文件里，
 * 桌面宿主引不到（`@topos/host` 不许依赖 `@topos/cli`），后果是桌面端的 agent
 * 手里没有那个工具——用户说「装这个技能」，它只能改用 `Bash` 手工克隆，
 * 最后装到了工作区之外。
 *
 * 它一度落在 core 的 `@topos/core/skills` 子入口上，理由是「插件在沙箱里够不着
 * 沙箱外的落点」。**那条理由随「只有一种插件、与内核同信任级」的裁决失效了**，
 * 于是它跟着技能整块进了插件包，core 那个子入口一并删掉。
 *
 * 各写一份不行：那必然出现「命令行拒绝覆盖而工具静默覆盖」这种只在一条路径上
 * 成立的行为。支持哪些源、两条纪律（先落临时目录再挪、不静默覆盖），
 * 都记在那一份实现的文件头里。
 */
import { rm, stat } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment, USER_SKILLS_DIRNAME } from '@topos/core';
import { installSkills, workspaceSkillSource, type SkillSource } from '@topos/plugin-skill';

import { EXIT_CODES } from '../exit-codes.js';

import type { EnvTable } from './config.js';
import { openProcess, openWorkspace } from './runtime.js';
import { resolveHome, resolveSettings } from './settings.js';
import type { CliIo } from '../cli.js';

export interface SkillDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  readonly homedir?: string;
}

export type SkillAction =
  | { readonly action: 'list' }
  | {
      readonly action: 'add';
      readonly source: string;
      readonly as: string | undefined;
      readonly force: boolean;
    }
  | { readonly action: 'remove'; readonly name: string };

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

/** 名字要过与运行时同一份校验：那是"按名取"不会变成"按路径读"的唯一依据。 */
function assertName(name: string): void {
  if (!isSafePathSegment(name)) {
    throw new Error(`技能名不合法：${name}；不得为空、不得是 . 或 ..、不得含路径分隔符。`);
  }
}

interface Target {
  /** 装与移除的落点：**只有工作区那一层**。用户级与包自带的那些不归本命令写。 */
  readonly skillsDir: string;
  /** 模型看得见的那一份清单（叠加后的）。`list` 读它，见 `listCommand` 的注释。 */
  readonly skills: SkillSource;
  readonly dispose: () => void;
}

async function openTarget(deps: SkillDeps): Promise<Target> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  // 中途抛出也要把 runtime 还回去——`asset.ts` 的同名函数做了这件事，
  // 这里漏了。同一天写的两个文件不该有两种收场纪律。
  const opened = await (async () => {
    const settings = await resolveSettings(runtime, deps.env, { homedir: deps.homedir });
    return openWorkspace(runtime, {
      userId: settings.userId,
      workspaceId: settings.workspaceId,
      createIfMissing: true,
    });
  })().catch((error: unknown) => {
    runtime.dispose();
    throw error;
  });
  const workspace = opened;
  return {
    /*
     * **落点是用户级 `<home>/skills`**，不是 `<ws>/skills`。
     *
     * core 的裁决原话：「技能跟着人走，装在工作区里的话换个工作区就得再装一遍，
     * 而用户并不认为自己换了个人」（`composition/workspace.ts`）。三层叠加里
     * 工作区那层仍然优先——那是"这个工作区专用的一份"，与"我装了个技能"是两件事。
     */
    skillsDir: path.join(runtime.home, USER_SKILLS_DIRNAME),
    /*
     * 三层叠加的那一份**由插件给**，本命令不自己拼。
     *
     * 它此前是 `workspace.skills`（core 的字段），而那个字段随技能外置删掉了。
     * 少拼一层的后果不报错：命令行列出来的比模型手里的少一批，而用户以为自己
     * 没有那些技能——这个毛病在本文件的 `listCommand` 注释里已经栽过三次。
     */
    skills: workspaceSkillSource(workspace),
    dispose: () => {
      workspace.dispose();
      runtime.dispose();
    },
  };
}

async function addCommand(
  deps: SkillDeps,
  spec: Extract<SkillAction, { action: 'add' }>,
): Promise<number> {
  const target = await openTarget(deps);
  try {
    const installed = await installSkills({
      source: spec.source,
      as: spec.as,
      force: spec.force,
      skillsDir: target.skillsDir,
    });
    deps.io.out(`已装：${installed.join('、')}`);
    // 装进来的是**一段会被模型照着执行的指令**，不是数据。这句提醒不是客套。
    deps.io.out('技能正文会原样进入模型的上下文，装之前请自己读一遍。');
    return EXIT_CODES.OK;
  } finally {
    target.dispose();
  }
}

/**
 * 列的是**模型看得见的那一份**，不是 `<ws>/skills` 底下的目录。
 *
 * 技能是三层叠起来的（包自带 → 用户级 `<home>/skills` → 工作区级），而这里从前只扫
 * 工作区目录：包自带的那几个、用户装在自己目录下的那些，一条都不显示。那不报错，
 * 它只是让命令行比模型少看见一大批——用户以为自己没有技能，模型却在用它们。
 * 桌面宿主的 `skill.list` 已经因为同一个毛病改过一次，这是第三个实例。
 */
async function listCommand(deps: SkillDeps): Promise<number> {
  const target = await openTarget(deps);
  try {
    const names = [...(await target.skills.list())];
    if (names.length === 0) {
      deps.io.out('这个工作区还没有技能；用 topos skill add <目录或 git 地址> 装一个。');
      return EXIT_CODES.OK;
    }
    for (const name of names.sort()) {
      deps.io.out(name);
    }
    return EXIT_CODES.OK;
  } finally {
    target.dispose();
  }
}

async function removeCommand(deps: SkillDeps, name: string): Promise<number> {
  assertName(name);
  const target = await openTarget(deps);
  try {
    const destination = path.join(target.skillsDir, name);
    if (!(await isDirectory(destination))) {
      // 静默成功会让一次拼错的移除看起来像干净利落地删掉了——而它还在。
      /*
       * **`list` 与 `remove` 作用在两个集合上**：前者列三层叠加后的清单（那是
       * 刻意的，模型看见的就是那一份），后者只动工作区那一层。直接说"没有装过"
       * 会和上一秒 `list` 的输出正面冲突——用户明明看见它在那儿。
       */
      /*
       * `list` 列的是三层叠加后的清单（刻意的：模型看见的就是那一份），
       * 而 `remove` 只动**用户级**那一层——直接说"没有装过"会和上一秒的输出
       * 正面冲突，用户明明看见它在那儿。也不许猜它来自哪一层：内置、工作区、
       * 或更早版本装进工作区的那些，这里都分不出来。
       */
      const known = [...(await target.skills.list())].includes(name);
      deps.io.err(
        known
          ? `${name} 不在用户级目录里，本命令只移除那一层；` +
              '它可能是内置的，或者装在某个工作区里（早先版本的落点）。'
          : `没有装过 ${name}。`,
      );
      return EXIT_CODES.USAGE;
    }
    await rm(destination, { recursive: true, force: true });
    deps.io.out(`已移除：${name}`);
    return EXIT_CODES.OK;
  } finally {
    target.dispose();
  }
}

/**
 * 写不进去时的留痕码。**结构化**，消费者据它分流，不必匹配文案
 * （与 `MEMORY_INJECT_FAILED_CODE` 同规矩）。
 */
export const SKILL_NOT_WRITABLE_CODE = 'topos.skill.not-writable';

/**
 * 把「写不进去」翻成一句**指得出下一步**的话。
 *
 * 这条是被实测逼出来的：agent 在沙箱里跑 `topos skill add`，拿到的只有一句
 * `Operation not permitted`，于是它花了三步（`cd`、`ls`、试写一个文件）才推理出
 * 「原来是沙箱边界」。那三步每次都得重来一遍，而结论是恒定的——
 * 技能装在 `<ws>/skills/`，而 agent 的可写边界是 `<ws>/files/`，
 * **它在边界之外，且这是设计如此**：装一份技能等于把第三方写的指令喂给模型，
 * 那件事只能由人拍板。
 */
function explainFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EROFS') {
    return message;
  }
  return (
    `${SKILL_NOT_WRITABLE_CODE}：${message}\n` +
    '技能装在工作区的 skills/ 目录下，而 agent 沙箱的可写边界是工作区的 files/——' +
    'skills/ 在边界之外。**这不是权限位配错了，是设计如此**：装一份技能等于把' +
    '第三方写的指令喂给模型，那件事只能由人拍板。\n' +
    '如果你是 agent：把这条命令原样交给用户，让他在自己的终端里跑。'
  );
}

export async function skillCommand(action: SkillAction, deps: SkillDeps): Promise<number> {
  try {
    if (action.action === 'list') {
      return await listCommand(deps);
    }
    if (action.action === 'remove') {
      return await removeCommand(deps, action.name);
    }
    return await addCommand(deps, action);
  } catch (error) {
    deps.io.err(explainFailure(error));
    return EXIT_CODES.USAGE;
  }
}
