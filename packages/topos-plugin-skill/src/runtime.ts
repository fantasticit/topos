/**
 * 技能插件**接进一次运行**的那几样：配置口袋、三层来源、工具贡献、提示词目录、
 * 标志与变量。
 *
 * ## `Skill` 从默认工具表里出来了，而这件事有一处必须写清楚
 *
 * 它此前是 `DEFAULT_TOOL_NAMES` 的**第一项**（"顺序即呈现顺序：技能在前，执行在后"），
 * 而 `prompt-flags.ts` 对它有一条**恒真特判**：`config.tools === undefined` 时
 * `hasNamedTool(config, 'Skill')` 直接返回真，理由是"内置表含 Skill"。
 * 两样都跟着搬走了：现在**装了才有**，判据与 `skillToolExtension` 里那道装配条件
 * 逐字同义。缺省若仍留在真上，一台没装本插件的机器会被发一段「先看清单、再用
 * `Skill` 取正文」的指令，而它手上根本没有那个工具——**不响**。
 *
 * ## `'skill'` 这个 `ToolKind` 一个字都没动
 *
 * 它已经写进历史会话日志（`tool.started` / `tool.finished` 都带类别），
 * 而**搬包不等于改已录事实**。类别现在由 `Skill` 工具自身声明，core 不再按
 * 插件工具名维护映射。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  pluginPromptFlag,
  type SectionOrigin,
  type Tool,
  type ToolExtension,
  type WorkspaceContext,
} from '@topos/core';
import { pluginCatalogChangeAccess } from '@topos/plugin-node-api';

import { createPresetSkills } from './assets.js';
import type { SkillSource } from './ports.js';
import { createNodeSkillSource, USER_SKILLS_DIRNAME } from './source.js';
import { createUserSkills, userSkillsDirOf } from './user-skills.js';
import { overlaySkillSource } from './overlay.js';
import { enabledSkillSource } from './enabled-source.js';
import { readDisabledSkills } from './state.js';
import { createSkillTool } from './tool.js';
import { createSkillInstallTool } from './install-tool.js';

/** 本包的 id。提示词目录的来源标识与它一致，`order` 越界时错误信息里印的就是它。 */
export const SKILL_PLUGIN_ID = '@topos/plugin-skill';

/** 「这个部署认不认技能」。**不给即整块不装**：没有 `Skill`、没有清单、没有那一节。 */
export const SKILL_CONFIG_KEY = 'topos.skill';

/** 技能那一节提示词的装配标志名（`56-skills.md` 的 `when`）。 */
export const SKILL_PROMPT_FLAG = pluginPromptFlag(SKILL_PLUGIN_ID);

/** 技能名称索引那个模板变量的名字（`56-skills.md` 里插值到的就是它）。 */
export const SKILL_ROSTER_VAR = 'skillRoster';

/** 常驻提示只承担发现，不让安装规模把每轮系统提示无限撑大。 */
const SKILL_PROMPT_NAME_LIMIT = 24;

export interface SkillRuntimeConfig {
  /**
   * 技能来源。不给即按标准三层叠加自建（见 `workspaceSkillSource`）。
   *
   * 显式给了就**不叠内置**：调用方说了算。硬塞的话每个用例都得先把内置的减掉，
   * 而"注入了一个来源"这件事本身就意味着调用方要的是一个干净的世界。
   */
  readonly skills?: SkillSource | undefined;
}

/** 本包从 `AgentConfig` 上只读这一样。 */
export interface SkillHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

/** 取本次运行的技能配置。**认不出即这个部署没有技能这回事**。 */
export function skillConfigOf(config: SkillHostConfig): SkillRuntimeConfig | undefined {
  return config.extensions?.[SKILL_CONFIG_KEY] as SkillRuntimeConfig | undefined;
}

const sources = new WeakMap<WorkspaceContext, SkillSource>();

/**
 * 这个工作区的技能来源：**工作区 > 用户级（`<home>/users/<uid>/skills`）> 包自带**。
 *
 * 越靠近具体场景的越说了算。反过来的话，用户改了全局那份技能，某个工作区里却还在
 * 用包自带的，且看不出为什么。用户级那一层是**安装的落点**：技能跟着人走，装在
 * 工作区里的话换个工作区就得再装一遍，而用户并不认为自己换了个人。
 *
 * ## 为什么这三层住在插件里，而不是让两个组合根各拼一遍
 *
 * 它此前是 `openWorkspaceContext` 里的一段——也就是说"技能从哪来"只有一个答案。
 * 外置之后若让每个宿主自己拼，第一个少写一层的宿主会得到一份**比模型少一批**的
 * 清单，而那不报错：界面上遍寻不着的技能，模型却在用。
 *
 * **按工作区记一份是省事，不是同一性要求**（与产物那边的资料库同一条）：
 * `overlaySkillSource` 是纯装饰，造两份行为逐字相同；记一份只是免得
 * `control.ts` / `skill.ts` 那几条路径每问一次就新建三个 Node 来源。
 */
export function workspaceSkillSource(workspace: WorkspaceContext): SkillSource {
  const hit = sources.get(workspace);
  if (hit !== undefined) {
    return hit;
  }
  const made = overlaySkillSource(
    createNodeSkillSource({ dir: path.join(workspace.scope.dir, USER_SKILLS_DIRNAME) }),
    overlaySkillSource(createUserSkills(workspace.process, workspace.userId), createPresetSkills()),
  );
  sources.set(workspace, made);
  return made;
}

/**
 * 本轮运行用的技能来源：三层叠加之后**再按停用集过滤**的一份快照。
 *
 * `Skill` 工具与名称索引必须吃同一份快照（调用方负责只调一次）：一轮之内集合固定，
 * 不会出现「提示词里有、工具取不到」或反过来的分裂。
 */
export async function enabledWorkspaceSkillSource(
  workspace: WorkspaceContext,
): Promise<SkillSource> {
  return enabledSkillSource(
    workspaceSkillSource(workspace),
    await readDisabledSkills(workspace.process.docs, workspace.userId),
  );
}

/** 这次运行按哪一份来源取技能正文。**认不出即没有**。 */
export function skillSourceFor(
  workspace: WorkspaceContext,
  config: SkillHostConfig,
): SkillSource | undefined {
  const skills = skillConfigOf(config);
  if (skills === undefined) {
    return undefined;
  }
  return skills.skills ?? workspaceSkillSource(workspace);
}

/**
 * `Skill` 的工具贡献。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：来源缺省要从 `run` 上的工作区推
 * （三层叠加的第一层是 `<ws>/skills`），而组合根造 `extraTools` 的时候 `run`
 * 还不存在。宿主真要自己给一份来源，走配置口袋里的 `skills` 字段。
 */
export function skillToolExtension(): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    const skills = skillSourceFor(run.session.workspace, config);
    return [createSkillTool({ skills: skills ?? workspaceSkillSource(run.session.workspace) })];
  };
}

/**
 * 技能安装也由本插件声明并装配。宿主只提供通用运行上下文：用户级数据根、
 * 本轮中止信号与提问通道；没有提问通道时明确降级为不注册。
 */
export const SKILL_CATALOG_CHANGE_TOPIC = 'user-skills';

export function skillInstallToolExtension(): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    if (config.ask === undefined) {
      return [];
    }
    const tool = createSkillInstallTool({
      ask: config.ask,
      skillsDir: userSkillsDirOf(run.session.workspace.process, run.session.workspace.userId),
      signal: run.signal,
    });
    return [
      {
        ...tool,
        async execute(input, context) {
          const result = await tool.execute(input, context);
          if (result.ok) {
            pluginCatalogChangeAccess(config)?.emit(SKILL_CATALOG_CHANGE_TOPIC);
          }
          return result;
        },
      },
    ];
  };
}

/**
 * 本包自带的提示词节所在目录（`56-skills.md`）。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`。
 */
export const SKILL_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`**：缺省是核心来源，而核心来源允许的区间是 [0, 99]——
 * 忘了这个字段，本包的节会被照单收下并插到安全约束节**之前**，且没有任何一处报错。
 */
export function skillPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: SKILL_PROMPTS_DIR, origin: { kind: 'plugin', plugin: SKILL_PLUGIN_ID } };
}

/**
 * 本包那一个提示词标志的**唯一翻译处**。
 *
 * 判据与 `skillToolExtension` 里那道装配条件**逐字同义**——两者一分家，就是
 * "提示词说你有 `Skill`、工具表里没有"，而模型会照着说明去调一个不存在的工具。
 */
export function skillPromptFlags(config: SkillHostConfig): Readonly<Record<string, boolean>> {
  return { [SKILL_PROMPT_FLAG]: skillConfigOf(config) !== undefined };
}

/**
 * 技能**名称索引**那个模板变量的唯一产出处，走 `promptContext.vars` 递进去。
 *
 * ## 为什么只放名称，不放完整清单
 *
 * 完整清单包含名字与描述，实测包自带那批吐 **2,287 字符**，每一轮请求都发太贵；
 * 但只报数量又让模型在看不到任何候选的前提下自行决定查询，实际经常完全不查。
 * 名称索引是两者之间的最小发现面：足以让明确引用与明显匹配直接按名加载，描述与正文
 * 仍由 `Skill` 按需取得。
 *
 * ## 为什么最多 24 个
 *
 * 用户可以持续安装技能，系统提示是每轮成本，不能随目录无限增长。超出的数量如实写出，
 * 模型仍可不给 `name` 查询完整清单。被召唤专家的命名空间技能只在当前任务出现，优先
 * 放进索引；这只改变提示里的发现顺序，不改变完整清单与正文加载的来源优先级。
 *
 * **兜底留在这里**：`renderTemplate` 对缺变量是抛错，而调用 `assembleAgentPrompt`
 * 的路径不止组合根一条。兜底说的是**状态本身**，不是伪装成空清单——「未提供」
 * 与「当前没有已登记的技能」是两件事；前者还得说出下一步（不给 `name` 调 `Skill`）。
 */
export function skillPromptVars(skillNames?: readonly string[]): Readonly<Record<string, string>> {
  if (skillNames === undefined) {
    return { [SKILL_ROSTER_VAR]: '未提供；不给 name 调用 Skill 查看清单' };
  }
  if (skillNames.length === 0) {
    return { [SKILL_ROSTER_VAR]: '当前没有已登记的技能' };
  }

  const namespaced = skillNames.filter((name) => name.includes('/'));
  const regular = skillNames.filter((name) => !name.includes('/'));
  const visible = [...namespaced, ...regular]
    .slice(0, SKILL_PROMPT_NAME_LIMIT)
    .map((name) => JSON.stringify(name));
  const omitted = skillNames.length - visible.length;
  return {
    [SKILL_ROSTER_VAR]: `${visible.join('、')}${omitted > 0 ? `；另有 ${String(omitted)} 份未列出` : ''}`,
  };
}
