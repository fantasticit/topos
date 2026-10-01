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
 * ## 留在 core 的三样，各有各的理由
 *
 *  - **`'skill'` 这个 `ToolKind`**：它已经写进历史会话日志，改它等于改已录事实。
 *    `Skill` 工具自己声明这个类别，core 不再按插件工具名维护映射。
 *  - **`USER_SKILLS_DIRNAME` / `SKILL_FILE_NAME` / `ARCHIVE_SUFFIXES`**：它们在
 *    `@topos/core/protocol`。`protocol/` 零运行时依赖是它存在的全部理由，
 *    而 webview 引的正是它（界面上「上传压缩包装成技能」要认同一套后缀）。
 *  - **`<ws>/skills` 这个目录名**：它在 `WorkspacePaths.skills` 上，是**布局**不是能力。
 *    插件没装的时候那条路径照样存在。
 *
 * ## 各模块守什么
 *
 *  - `ports.ts`：来源端口——技能是什么、放在哪由宿主决定，工具只负责按名取；
 *  - `tool.ts`：`Skill` 本身，含子文件那条**只读、且只到这一份技能目录为止**的路；
 *  - `source.ts`：目录形态的来源（`<dir>/<name>/SKILL.md`）；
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
  createDeclaredSkillSource,
  createNodeSkillSource,
  findSkillFile,
  type DeclaredSkillSourceOptions,
  type NodeSkillSourceOptions,
} from './source.js';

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
  createUserSkills,
} from './assets.js';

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
