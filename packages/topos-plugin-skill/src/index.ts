/**
 * `@topos/plugin-skill` —— 技能：**按名加载的一份做法说明，外加它自己的脚本目录**。
 *
 * 它此前是 `@topos/core` 的 `src/tools/skill.ts` + `src/tools/ports.ts` 里的
 * `SkillSource` + `src/node/skill-{source,archive,install,install-tool}.ts` +
 * `src/composition/assets.ts` 里技能那三分之一 + `src/composition/catalog.ts` 里的
 * `skillCatalogOf` + `prompts/28-skills.md` + `assets/skills/`，一共七处。
 *
 * **一个装配字段都没留下**：`WorkspaceContext.skills`、`WorkspaceConfig.skills`、
 * `DefaultToolsOptions.skills`、`DEFAULT_TOOL_NAMES` 里那一项、`PROMPT_FLAG_NAMES`
 * 里那一行（连同它那条**恒真特判**）、`PROMPT_VAR_NAMES` 里的 `skillCatalog`，
 * 全都跟着走了。core 的标志闭集因此**空了**——那正是收缩做完的样子。
 *
 * ## core 不再保存本领域常量
 *
 *  - 工具展示由插件自己的 `uiPresentation` 声明，core 不按工具名维护领域类别。
 *  - 资产目录、正文文件名与压缩包后缀也全部由本插件拥有。
 *
 * ## 各模块守什么
 *
 *  - `ports.ts`：来源端口——技能是什么、放在哪由宿主决定，工具只负责按名取；
 *  - `tool.ts`：`Skill` 本身，含子文件那条**只读、且只到这一份技能目录为止**的路；
 *  - `source.ts`：目录形态、目录名与正文文件名；
 *  - `assets.ts`：包自带的那批 + 用户级落点；
 *  - `catalog.ts`：清单（名字 + 适用时机），模型据它决定取不取；
 *  - `archive.ts` / `install.ts` / `install-tool.ts`：装一份新技能，含 `skill_install`；
 *  - `runtime.ts`：接进一次运行的那几样，含三层叠加的来源。
 *
 * ## 组合根要做四件事
 *
 *  1. `extensions[SKILL_CONFIG_KEY]` —— 不给即整块不装；
 *  2. `toolExtensions: [skillToolExtension()]`；
 *  3. `promptDirs` 加上 `skillPromptDir()`；
 *  4. `promptContext.flags` 并进 `skillPromptFlags(config)`，
 *     `promptContext.vars` 并进 `skillPromptVars(await source.list())`。
 *
 * 第 2 与第 4 条**必须同进同出**；第 4 条里的变量漏了更坏——那一节照常渲染，
 * 只是名称索引被掏空，模型于是"知道有技能这回事，但一个名字都看不到"。
 *
 * **本包不注册任何进程级的东西**，因此没有 `register.ts`：它不发模型可见事件、
 * 不挂拦截器、不登记工作项执行体。引它只是为了拿到上面那几个函数。
 */
export type { SkillSource } from './ports.js';

export { SKILL_TOOL_NAME, createSkillTool, type SkillToolOptions } from './tool.js';

export {
  SKILL_FILE_NAME,
  USER_SKILLS_DIRNAME,
  createDeclaredSkillSource,
  createNodeSkillSource,
  findSkillFile,
  type DeclaredSkillSourceOptions,
  type NodeSkillSourceOptions,
} from './source.js';

export {
  SKILL_EXPERT_EXTENSION_KEY,
  expertSkillDirsOf,
  migrateLegacyExpertSkills,
  skillNameOf,
} from './expert-package.js';

/*
 * 专家自带技能：命名空间 + 跟着主人走（`topos-expert-market` 第 5 步）。
 * 消费者是组合根（它手里才有"这台机器上装了哪些专家包"与"这一段带着谁"）。
 */
export {
  SKILL_NAMESPACE_SEPARATOR,
  dormantSkillNames,
  expertSkillLayer,
  namespacedSkillName,
  namespacedSkillSource,
  skillsFollowingSummon,
  type NamespacedSkillContribution,
} from './namespace.js';

export { dormantExpertSkills, expertSkillContributionsOf } from './expert-packages.js';

export {
  BUILTIN_ASSETS_DIR,
  BUILTIN_SKILLS_DIR,
  createBuiltinSkills,
  createPresetSkills,
} from './assets.js';

export { createUserSkills, userSkillsDirOf, type UserSkillsHome } from './user-skills.js';

export { skillCatalogOf } from './catalog.js';

/**
 * 装一份新技能。`skill_install` 是**模型能改自己此后的行为指引**的那条路，
 * 因此它每一次都要用户当场点头——闸在工具里，不在装配点。
 */
export {
  ARCHIVE_SUFFIXES,
  SKILL_INSTALL_CHOICES,
  SKILL_INSTALL_TOOL_NAME,
  archiveBaseName,
  createSkillInstallTool,
  installSkills,
  isArchiveFile,
  type ExtractOptions,
  type InstallSpec,
  type SkillInstallToolOptions,
} from './install-tool.js';

export {
  SKILL_CONFIG_KEY,
  SKILL_PLUGIN_ID,
  SKILL_PROMPTS_DIR,
  SKILL_PROMPT_FLAG,
  SKILL_ROSTER_VAR,
  skillConfigOf,
  skillInstallToolExtension,
  skillPromptDir,
  skillPromptFlags,
  skillPromptVars,
  skillSourceFor,
  skillToolExtension,
  workspaceSkillSource,
  type SkillHostConfig,
  type SkillRuntimeConfig,
} from './runtime.js';

export { default as skillPlugin } from './plugin.js';
