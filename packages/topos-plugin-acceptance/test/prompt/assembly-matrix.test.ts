/**
 * 装配矩阵：对发行策略（`distribution/topos-plugin-bundles.json`）的每个 profile，
 * {每个带提示词节的插件 开 / 关} × {单人 / 团长 / 成员 / 子代理} × {只读 / 可写} ×
 * {动态标志 全真 / 全假}，每一格都用 core 真正的 `assemblePrompt` 装一遍系统提示词，然后
 * 断言（design §一 原则 1 的机检）：
 *
 *  1. 提示词里每个反引号包着的 `xxx_yyy` 形工具名，都在这一格的工具表里；
 *  2. 每个「见「X」那一节」引用的 X，都是这一格装配结果里的一个标题；
 *  3. 没有任何 `{{var}}` 原样留在正文里，且每一格都装得出来（无 `MISSING_VAR` / `UNKNOWN_FLAG`）。
 *
 * 另加内部词闸的 md 那一半：ESLint 规则扫 `description:` 与 `toolFailure(`，这里扫进系统
 * 提示词的每一节正文，词表与规则共用同一份（`tools/eslint-plugin-topos/internal-jargon-patterns.cjs`）。
 *
 * ## 为什么住在验收包
 *
 * 平台包（host / cli）的测试树不许读发行清单、不许出现插件标识——那是「平台不认识任何
 * 具体插件」这条边界的机检。而这张矩阵要的恰恰是跨插件的事实：谁贡献了哪些节、哪些工具、
 * 哪些标志与变量。验收包就是跨插件接线的家，这里可以 import 插件包，于是角色标志名、
 * 工具名、变量名全部从各插件导出的常量取，不手抄。
 *
 * ## 为什么是静态矩阵，不是真起一次 agent
 *
 * 真装配要走组合根 → `materializePluginRunContributions` → `createAgent`，每一格数秒，且角色
 * 切换各要一套会话状态；矩阵数万格，做不起。退一步：**正文与装配函数是真的，工具表与
 * 标志是按装配规则静态推出来的**：
 *  - 节：每个插件的 `prompts/*.md`，经 `parsePromptSection` + `assertOrderAllowed`，与运行时
 *    `loadPromptSections` 同一条路；
 *  - 工具表：manifest 的 `declares.tools[].id`。运行时 `materializedTool` 拒收任何不在这张表上的
 *    工具，因此它是工具表的**上界**，拿上界判「引用的工具不存在」只会漏不会误报；
 *  - 标志：`plugin.<id>` 随插件在场与否取值（组合根的 `catalogPluginPromptsOf`），插件自己声明的
 *    动态标志在插件缺席时为假、在场时两种取值都跑；团队的角色标志按 `teamPromptFlags` 推。
 *
 * ## 矩阵为什么够
 *
 * 每一节的 `when` 只认一个标志（`section.ts` 的裁决），于是"某一节引用了一个不存在的工具"
 * 只取决于「这一节的插件在场」∧「那件工具的插件缺席」，与第三方无关。对带提示词节的插件取
 * 全幂集、按 manifest 的 `requires` 剔掉装不出来的组合，两件事的每种搭配都覆盖；不带节的插件
 * 只会把工具表加宽，固定缺席是最严的一格。
 *
 * ## 角色模型（与 `teamPromptFlags` / `member.ts` / `child.ts` 逐条对照）
 *
 *  - 单人：`teamAdmin` = 团队插件在场（管理面只在没选团队时装）；其余团队标志假。
 *  - 团长：`teamLeader`；`teamAdmin` 假，管理面三件套不装；`teamSubagent` = 子代理插件在场。
 *  - 成员：`teamMember`；剔 `subagent_*` 与管理面三件套，`plugin.<subagent>` 覆盖为假；
 *    `plugin.<work>` 只在专家白名单含 `work_*` 时为真——两种都跑（不含时工作项工具也不在表上）；
 *    `subagentAsk` 随 `...base` 继承，两种取值都跑。
 *  - 子代理：删掉工作项键，`plugin.<work>` 覆盖为假；父运行分单人与团长两种。子代理面按
 *    `child.ts` 的 `nestedSubagentConfig` 留或删——深度允许且白名单含全部 `subagent_*` 时
 *    工具与 `plugin.<subagent>` 都在、`subagentAsk` 两种取值都跑，否则两者都不在；两种都跑
 *    （缺省上限为 1，产线上只有「不可再派」那一种，另一种守的是放开之后的判定机制）。
 *    团队那一份由团队插件挂的派生运行投影器（`derived-run.ts`）摘掉：四枚角色标志全假，
 *    黑板与管理面工具都不在表上——父为团长时那一格就是被修的那个洞。
 *
 * ## 延迟加载（`openspec/changes/topos-deferred-capabilities`）
 *
 * 延迟与否只由「运行有没有专家白名单」决定（D3），而白名单已经编码在角色模型里：成员带白名单，
 * 不延迟；单人、团长与子代理按无白名单的运行建模，延迟。延迟的那一格里，在场插件声明的组只要还有
 * 一件工具在这一格的工具表上就激活：它的节剔出系统提示词、核心索引节出现、表上多一件加载工具。
 * 剔出去的节随加载结果送达——它们的正文按「全部组都已加载」那一刻检查：正文接在系统提示词后面，
 * 工具表就是这一格原本的那张（组内工具展开后都在）。因此这里不另开一轴，`PROMPT_FLAG_NAMES`
 * 多出的 `deferredCapabilities` 由角色推出，与 `readOnly` 那一轴各管各的。
 *
 * ## 变量提供方
 *
 * 按「谁在场 / 哪个标志为真时提供哪些变量」建模：团章四个随团队在场（`teamPromptVars`），
 * 管理面两个随 `teamAdmin`（`teamAdminPromptVars`），`expertRoster` / `skillRoster` /
 * `workflowRoster` 随各自插件在场（各 run contribution 的 `promptVars`）。名字由这些函数的
 * 返回键给出。**不从节里反推名单**：那样拼错的 `{{var}}` 会自动"有人提供"，变异实测杀不死。
 *
 * 矩阵是静态的：改 `child.ts` / `member.ts` 的标志覆盖不会让它红，那两处的事实写在上面的
 * 角色模型里，改了代码要同步改这里。
 */
import { DEFAULT_TASK_PREFERENCES, taskPreferencePromptVars } from '@/task-preferences.js';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BUILTIN_PROMPTS_DIR,
  PROMPT_FLAG_NAMES,
  LOAD_CAPABILITY_TOOL_NAME,
  PromptError,
  deferredCapabilityIndexOf,
  type ActiveDeferredGroup,
  assemblePrompt,
  renderSections,
  assertOrderAllowed,
  parsePromptSection,
  pluginPromptFlag,
  promptVarsOf,
  type PromptSection,
} from '@topos/core';
import { SKILL_PLUGIN_ID, skillPromptVars } from '@topos/plugin-skill';
import {
  SUBAGENT_ASK_PROMPT_FLAG,
  SUBAGENT_PLUGIN_ID,
  SUBAGENT_TOOL_NAMES,
  subagentPromptVars,
} from '@topos/plugin-subagent';
import {
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_ADMIN_TOOL_NAMES,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PLUGIN_ID,
  TEAM_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
  teamAdminPromptVars,
  teamPromptVars,
} from '@topos/plugin-team';
import { WORK_CATALOG_PROMPT_FLAG, WORK_TOOL_NAMES } from '@topos/plugin-work';
import { WORKFLOW_PLUGIN_ID, workflowPromptVars } from '@test-plugin/workflow';
import { describe, expect, it } from 'vitest';

import { HOST_PROMPT_DIRS, PLUGIN_INTERNAL_TERMS_VAR } from '@/prompts.js';

const require = createRequire(import.meta.url);
const { INTERNAL_JARGON_WORDS, scanJargon } =
  require('eslint-plugin-topos/internal-jargon-patterns.cjs') as {
    readonly INTERNAL_JARGON_WORDS: readonly string[];
    readonly scanJargon: (text: string) => readonly { index: number; word: string }[];
  };

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/** 两个组合根各自的核心目录：命令行只有 core 自带那份，桌面另加宿主人格节。 */
const PROFILES: readonly { readonly name: string; readonly coreDirs: readonly string[] }[] = [
  { name: 'desktop', coreDirs: [BUILTIN_PROMPTS_DIR, ...HOST_PROMPT_DIRS.map((e) => e.dir)] },
  { name: 'cli', coreDirs: [BUILTIN_PROMPTS_DIR] },
];

/** 团队的四个角色标志：由角色与在场集合决定取值，不进"动态标志两种取值都跑"那一轴。 */
const TEAM_ROLE_FLAGS: readonly string[] = [
  TEAM_PROMPT_FLAG,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
];
const TEAM_ADMIN_TOOLS: ReadonlySet<string> = new Set(TEAM_ADMIN_TOOL_NAMES);
const SUBAGENT_TOOLS: readonly string[] = SUBAGENT_TOOL_NAMES;
const WORK_TOOLS: readonly string[] = WORK_TOOL_NAMES;

/** 提示词变量的提供方：插件在场即提供；带 `flag` 的只在那个标志为真时提供。 */
const VAR_PROVIDERS: readonly {
  readonly plugin: string;
  readonly flag?: string;
  readonly vars: readonly string[];
}[] = [
  { plugin: TEAM_PLUGIN_ID, vars: Object.keys(teamPromptVars()) },
  {
    plugin: TEAM_PLUGIN_ID,
    flag: TEAM_ADMIN_PROMPT_FLAG,
    vars: Object.keys(teamAdminPromptVars()),
  },
  { plugin: SUBAGENT_PLUGIN_ID, vars: Object.keys(subagentPromptVars()) },
  { plugin: SKILL_PLUGIN_ID, vars: Object.keys(skillPromptVars()) },
  { plugin: WORKFLOW_PLUGIN_ID, vars: Object.keys(workflowPromptVars(0)) },
];

/**
 * 反引号里形如 `xxx_yyy` 却**不是工具名**的参数名：只在它所属的那件工具在表上时放行。
 * 名单要短——一个参数名能进来，前提是它在工具 schema 里确实存在。
 */
const PARAMETER_OF_TOOL: Readonly<Record<string, string>> = { retry_of: SUBAGENT_TOOL_NAMES[0] };

const TOOL_REFERENCE = /`([a-z]+(?:_[a-z]+)+)`/gu;
const SECTION_REFERENCE = /「([^」]+)」那一节|见「([^」]+)」/gu;
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t]*$/gmu;
const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---/u;
const WHEN_FIELD = /^when:[ \t]*(!?)([A-Za-z_][A-Za-z0-9_.]*)/mu;

interface PromptFile {
  readonly path: string;
  readonly text: string;
}

interface BundledPlugin {
  readonly id: string;
  readonly tools: readonly string[];
  /** manifest 声明的延迟加载组：组名、摘要、组内工具、节 id。 */
  /** 能力标题：组没写 `title` 时索引行用它（与 `resolveDeferredToolGroups` 同一条缺省）。 */
  readonly title: string;
  readonly deferred: readonly {
    readonly id: string;
    readonly title?: string;
    readonly summary: string;
    readonly tools: readonly string[];
    readonly prompts: readonly string[];
  }[];
  readonly requires: readonly string[];
  readonly sections: readonly PromptSection[];
  /** 节的 `when` 引用的、由本插件自己声明的动态标志（不含 `plugin.*`、核心闭集与团队角色标志）。 */
  readonly dynamicFlags: readonly string[];
  readonly promptFiles: readonly PromptFile[];
}

type Role = 'solo' | 'leader' | 'member' | 'child';
type ParentRole = 'solo' | 'leader';

interface Cell {
  readonly present: ReadonlySet<string>;
  readonly role: Role;
  /** 仅成员有意义：专家白名单里有没有 `work_*`（`member.ts` 据此决定工作项标志与工具）。 */
  readonly memberWork: boolean;
  /** 仅子代理有意义：派出它的父运行是单人还是团长。 */
  readonly parent: ParentRole;
  /** 仅子代理有意义：它还能不能再派一层（深度允许且白名单含全部 `subagent_*`）。 */
  readonly childNested: boolean;
  readonly readOnly: boolean;
  readonly dynamic: boolean;
}

function markdownFilesOf(dir: string): readonly PromptFile[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((entry) => entry.endsWith('.md'))
    .sort()
    .map((entry) => {
      const file = path.join(dir, entry);
      return { path: file, text: readFileSync(file, 'utf8') };
    });
}

function whenFlagOf(text: string): string | undefined {
  const block = FRONTMATTER.exec(text)?.[1];
  const field = block === undefined ? null : WHEN_FIELD.exec(block);
  return field?.[2];
}

function manifestOf(dir: string): {
  readonly tools: readonly string[];
  readonly requires: readonly string[];
  readonly declaresPrompts: boolean;
  readonly title: string;
  readonly deferred: BundledPlugin['deferred'];
} {
  const raw = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
    readonly toposPlugin: {
      readonly capability: { readonly requires: readonly string[]; readonly title: string };
      readonly declares: {
        readonly tools: readonly { readonly id: string }[];
        readonly prompts: readonly unknown[];
        readonly deferred?: BundledPlugin['deferred'];
      };
    };
  };
  return {
    tools: raw.toposPlugin.declares.tools.map((tool) => tool.id),
    requires: raw.toposPlugin.capability.requires,
    declaresPrompts: raw.toposPlugin.declares.prompts.length > 0,
    title: raw.toposPlugin.capability.title,
    deferred: raw.toposPlugin.declares.deferred ?? [],
  };
}

function isDynamicFlag(flag: string | undefined): flag is string {
  const coreFlags: readonly string[] = PROMPT_FLAG_NAMES;
  return (
    flag !== undefined &&
    !flag.startsWith('plugin.') &&
    !coreFlags.includes(flag) &&
    !TEAM_ROLE_FLAGS.includes(flag)
  );
}

function bundledPluginOf(id: string): BundledPlugin {
  const dir = path.join(workspaceRoot, 'packages', id.replace(/^@topos\//u, 'topos-'));
  const manifest = manifestOf(dir);
  const promptFiles = markdownFilesOf(path.join(dir, 'prompts'));
  if (manifest.declaresPrompts && promptFiles.length === 0) {
    throw new Error(`${id} 的 manifest 声明了提示词节，但包里没有 prompts/*.md`);
  }
  const origin = { kind: 'plugin' as const, plugin: id };
  const sections = promptFiles.map((file) => {
    const section = parsePromptSection(file.path, file.text);
    assertOrderAllowed(section, origin);
    return section;
  });
  const dynamicFlags = [
    ...new Set(promptFiles.map((file) => whenFlagOf(file.text)).filter(isDynamicFlag)),
  ];
  return {
    id,
    tools: manifest.tools,
    title: manifest.title,
    deferred: manifest.deferred,
    requires: manifest.requires,
    sections,
    dynamicFlags,
    promptFiles,
  };
}

function profilePluginIds(profile: string): readonly string[] {
  const policy = JSON.parse(
    readFileSync(path.join(workspaceRoot, 'distribution', 'topos-plugin-bundles.json'), 'utf8'),
  ) as {
    readonly profiles: Readonly<
      Record<string, { readonly plugins: readonly { readonly package: string }[] }>
    >;
  };
  const entry = policy.profiles[profile];
  if (entry === undefined) {
    throw new Error(`发行策略里没有 ${profile} profile`);
  }
  return entry.plugins.map((plugin) => plugin.package);
}

interface Violations {
  readonly tools: Map<string, string>;
  readonly sections: Map<string, string>;
  readonly vars: Map<string, string>;
  /** 延迟格里留在系统提示词的节提到了首步不在表上的工具（延迟组的工具展开前不在表上）。 */
  readonly firstStep: Map<string, string>;
  cellCount: number;
}

interface Matrix {
  readonly plugins: readonly BundledPlugin[];
  readonly promptPlugins: readonly BundledPlugin[];
  readonly coreFiles: readonly PromptFile[];
  readonly violations: Violations;
}

class MatrixBuilder {
  readonly plugins: readonly BundledPlugin[];
  readonly promptPlugins: readonly BundledPlugin[];
  private readonly pluginById: ReadonlyMap<string, BundledPlugin>;
  private readonly allSections: readonly PromptSection[];
  private readonly workId: string | undefined;

  constructor(profile: string, coreFiles: readonly PromptFile[]) {
    this.plugins = profilePluginIds(profile).map(bundledPluginOf);
    this.promptPlugins = this.plugins.filter((plugin) => plugin.sections.length > 0);
    this.pluginById = new Map(this.plugins.map((plugin) => [plugin.id, plugin]));
    this.allSections = [
      ...coreFiles.map((file) => parsePromptSection(file.path, file.text)),
      ...this.plugins.flatMap((plugin) => plugin.sections),
    ];
    // 工作项插件没导出自己的 id；它的合成标志导出了，按标志反查。
    this.workId = this.plugins.find(
      (plugin) => pluginPromptFlag(plugin.id) === WORK_CATALOG_PROMPT_FLAG,
    )?.id;
  }

  /** 带提示词节的插件取全幂集；其余插件固定缺席（见文件头「矩阵为什么够」）。 */
  private *presentSets(): Generator<ReadonlySet<string>> {
    const ids = this.promptPlugins.map((plugin) => plugin.id);
    const total = 2 ** ids.length;
    for (let mask = 0; mask < total; mask += 1) {
      const present = new Set(ids.filter((_, index) => (mask & (1 << index)) !== 0));
      const satisfiable = [...present].every((id) =>
        (this.pluginById.get(id)?.requires ?? []).every((dependency) => present.has(dependency)),
      );
      if (satisfiable) {
        yield present;
      }
    }
  }

  private *cells(): Generator<Cell> {
    for (const present of this.presentSets()) {
      const roles: readonly Role[] = [
        'solo',
        ...(present.has(TEAM_PLUGIN_ID) ? (['leader', 'member'] as const) : []),
        ...(present.has(SUBAGENT_PLUGIN_ID) ? (['child'] as const) : []),
      ];
      for (const role of roles) {
        for (const variant of this.variantsOf(role, present)) {
          for (const readOnly of [false, true]) {
            for (const dynamic of [true, false]) {
              yield { present, role, ...variant, readOnly, dynamic };
            }
          }
        }
      }
    }
  }

  /** 角色内部的变体轴：成员按白名单含不含 `work_*`，子代理按父运行与能否再派一层。 */
  private variantsOf(
    role: Role,
    present: ReadonlySet<string>,
  ): readonly Pick<Cell, 'memberWork' | 'parent' | 'childNested'>[] {
    if (role === 'member') {
      return [true, false].map((memberWork) => ({
        memberWork,
        parent: 'solo',
        childNested: false,
      }));
    }
    if (role !== 'child') {
      return [{ memberWork: false, parent: 'solo', childNested: false }];
    }
    const parents: readonly ParentRole[] = present.has(TEAM_PLUGIN_ID)
      ? ['solo', 'leader']
      : ['solo'];
    return parents.flatMap((parent) =>
      [true, false].map((childNested) => ({ memberWork: false, parent, childNested })),
    );
  }

  /** 派生运行（成员 / 子代理）在 `...base` 之上覆盖的那几枚标志。 */
  private derivedRunOverrides(cell: Cell): Readonly<Record<string, boolean>> {
    const subagentFlag = pluginPromptFlag(SUBAGENT_PLUGIN_ID);
    if (cell.role === 'member') {
      return {
        [subagentFlag]: false,
        [WORK_CATALOG_PROMPT_FLAG]:
          this.workId !== undefined && cell.present.has(this.workId) && cell.memberWork,
      };
    }
    if (cell.role === 'child') {
      return {
        [WORK_CATALOG_PROMPT_FLAG]: false,
        [subagentFlag]: cell.childNested,
        [SUBAGENT_ASK_PROMPT_FLAG]: cell.childNested && cell.dynamic,
        // 团队插件的派生运行投影器：四枚角色标志一律摘成假。
        ...Object.fromEntries(TEAM_ROLE_FLAGS.map((flag) => [flag, false])),
      };
    }
    return {};
  }

  private flagsOf(cell: Cell): Readonly<Record<string, boolean>> {
    const flags: Record<string, boolean> = { readOnly: cell.readOnly };
    for (const plugin of this.plugins) {
      flags[pluginPromptFlag(plugin.id)] = cell.present.has(plugin.id);
      for (const flag of plugin.dynamicFlags) {
        flags[flag] = cell.present.has(plugin.id) && cell.dynamic;
      }
    }
    const team = cell.present.has(TEAM_PLUGIN_ID);
    // 子代理先按父运行的角色继承（`...base`），再由派生覆盖与投影收窄。
    const role = cell.role === 'child' ? cell.parent : cell.role;
    flags[TEAM_PROMPT_FLAG] = team && role === 'leader';
    flags[TEAM_MEMBER_PROMPT_FLAG] = team && role === 'member';
    flags[TEAM_ADMIN_PROMPT_FLAG] = team && role === 'solo';
    flags[TEAM_SUBAGENT_PROMPT_FLAG] =
      team && role === 'leader' && cell.present.has(SUBAGENT_PLUGIN_ID);
    return { ...flags, ...this.derivedRunOverrides(cell) };
  }

  private varsOf(
    cell: Cell,
    flags: Readonly<Record<string, boolean>>,
  ): Readonly<Record<string, string>> {
    const vars: Record<string, string> = {
      ...promptVarsOf({ workspaceRoot: '/workspace', env: {} }),
      // 宿主自己填的平台变量；零声明时是空串。
      [PLUGIN_INTERNAL_TERMS_VAR]: '',
      ...taskPreferencePromptVars(DEFAULT_TASK_PREFERENCES),
    };
    for (const provider of VAR_PROVIDERS) {
      const provided =
        cell.present.has(provider.plugin) &&
        (provider.flag === undefined || flags[provider.flag] === true);
      if (provided) {
        for (const name of provider.vars) {
          vars[name] = `<${name}>`;
        }
      }
    }
    return vars;
  }

  private toolTableOf(cell: Cell): ReadonlySet<string> {
    const table = new Set([...cell.present].flatMap((id) => this.pluginById.get(id)?.tools ?? []));
    const drop = (names: Iterable<string>): void => {
      for (const name of names) {
        table.delete(name);
      }
    };
    if (cell.role === 'leader') {
      drop(TEAM_ADMIN_TOOLS);
    }
    if (cell.role === 'member') {
      drop(TEAM_ADMIN_TOOLS);
      drop(SUBAGENT_TOOLS);
      if (!cell.memberWork) {
        drop(WORK_TOOLS);
      }
    }
    if (cell.role === 'child') {
      drop(WORK_TOOLS);
      if (!cell.childNested) {
        drop(SUBAGENT_TOOLS);
      }
      // 团队键被投影器摘掉：黑板与管理面一件都不装。
      drop(this.pluginById.get(TEAM_PLUGIN_ID)?.tools ?? []);
    }
    return table;
  }

  /** 这一格激活的延迟组（见文件头「延迟加载」）：剔出的节与索引变量。 */
  private deferralOf(
    cell: Cell,
    table: ReadonlySet<string>,
  ): {
    readonly groups: readonly string[];
    readonly sections: ReadonlySet<PromptSection>;
    readonly index: string;
    /** 首步的工具表：延迟组的工具不在，加载工具在。 */
    readonly firstTable: ReadonlySet<string>;
  } {
    if (cell.role === 'member') {
      return { groups: [], sections: new Set(), index: '', firstTable: table };
    }
    const active = [...cell.present].flatMap((id) => {
      const plugin = this.pluginById.get(id);
      return (plugin?.deferred ?? [])
        .filter((group) => group.tools.some((tool) => table.has(tool)))
        .map((group) => ({ plugin, group }));
    });
    const groups: readonly ActiveDeferredGroup[] = active.map(({ plugin, group }) => ({
      group: {
        key: group.id,
        title: group.title ?? plugin?.title ?? group.id,
        summary: group.summary,
        owner: plugin?.id ?? '',
        toolNames: group.tools,
        sectionIds: group.prompts,
      },
      toolNames: group.tools.filter((tool) => table.has(tool)),
    }));
    const hidden = new Set(groups.flatMap((entry) => entry.toolNames));
    return {
      groups: active.map(({ group }) => group.id),
      sections: new Set(
        active.flatMap(({ plugin, group }) =>
          (plugin?.sections ?? []).filter((section) => group.prompts.includes(section.id)),
        ),
      ),
      // 与产线同一个函数，不在这里另写一份索引格式。
      index: deferredCapabilityIndexOf(groups),
      firstTable: new Set([
        ...[...table].filter((tool) => !hidden.has(tool)),
        ...(groups.length > 0 ? [LOAD_CAPABILITY_TOOL_NAME] : []),
      ]),
    };
  }

  build(): Violations {
    const out: Violations = {
      tools: new Map(),
      sections: new Map(),
      vars: new Map(),
      firstStep: new Map(),
      cellCount: 0,
    };
    for (const cell of this.cells()) {
      out.cellCount += 1;
      const label = describeCell(cell);
      let text: string;
      let system: string;
      const table = this.toolTableOf(cell);
      const deferral = this.deferralOf(cell, table);
      try {
        const flags = { ...this.flagsOf(cell), deferredCapabilities: deferral.groups.length > 0 };
        const vars = { ...this.varsOf(cell, flags), deferredCapabilityIndex: deferral.index };
        const context = { flags, vars };
        const kept = this.allSections.filter((section) => !deferral.sections.has(section));
        system = assemblePrompt(kept, context).text;
        text = [system, renderSections([...deferral.sections], context)].join('\n\n');
      } catch (error) {
        // 装不出来（MISSING_VAR / UNKNOWN_FLAG）也是一格的结论：记下来接着跑，不让一格炸掉整张矩阵。
        const code = error instanceof PromptError ? error.code : String(error);
        if (!out.vars.has(code)) {
          out.vars.set(code, `${label}：${error instanceof Error ? error.message : String(error)}`);
        }
        continue;
      }
      checkTools(
        text,
        deferral.groups.length > 0 ? new Set([...table, LOAD_CAPABILITY_TOOL_NAME]) : table,
        cell,
        out.tools,
      );
      // 首步那一格：留在系统提示词里的节，提到的工具必须已经在首步的表上。
      checkTools(system, deferral.firstTable, cell, out.firstStep);
      checkSectionReferences(text, label, out.sections);
      if (text.includes('{{') && !out.vars.has('{{')) {
        out.vars.set('{{', label);
      }
    }
    return out;
  }
}

function roleLabelOf(cell: Cell): string {
  if (cell.role === 'member') {
    return `member(${cell.memberWork ? '含' : '不含'} work_*)`;
  }
  if (cell.role === 'child') {
    return `child(父 ${cell.parent}，${cell.childNested ? '可' : '不可'}再派)`;
  }
  return cell.role;
}

function describeCell(cell: Cell): string {
  const present = [...cell.present].map((id) => id.replace(/^@topos\/plugin-/u, '')).sort();
  const role = roleLabelOf(cell);
  return `[${present.join(',') || '无插件'} | ${role} | ${cell.readOnly ? '只读' : '可写'} | 动态标志${cell.dynamic ? '真' : '假'}]`;
}

/** 同一个名字按角色各记一次：成员与子代理缺的是不同的工具，合成一条就看不出来。 */
function checkTools(
  text: string,
  table: ReadonlySet<string>,
  cell: Cell,
  out: Map<string, string>,
): void {
  for (const match of text.matchAll(TOOL_REFERENCE)) {
    const name = match[1] as string;
    const asParameterOf = PARAMETER_OF_TOOL[name];
    const allowed = table.has(name) || (asParameterOf !== undefined && table.has(asParameterOf));
    const key = `${name} @ ${cell.role}`;
    if (!allowed && !out.has(key)) {
      out.set(key, describeCell(cell));
    }
  }
}

function checkSectionReferences(text: string, cell: string, out: Map<string, string>): void {
  const headings = new Set([...text.matchAll(HEADING)].map((match) => (match[1] as string).trim()));
  for (const match of text.matchAll(SECTION_REFERENCE)) {
    const title = (match[1] ?? match[2]) as string;
    if (!headings.has(title) && !out.has(title)) {
      out.set(title, cell);
    }
  }
}

function listed(map: ReadonlyMap<string, string>): readonly string[] {
  return [...map].map(([what, where]) => `${what} ← ${where}`).sort();
}

function matrixOf(profile: {
  readonly name: string;
  readonly coreDirs: readonly string[];
}): Matrix {
  const coreFiles = profile.coreDirs.flatMap(markdownFilesOf);
  const builder = new MatrixBuilder(profile.name, coreFiles);
  return {
    plugins: builder.plugins,
    promptPlugins: builder.promptPlugins,
    coreFiles,
    violations: builder.build(),
  };
}

describe.each(PROFILES)('装配矩阵（$name 发行目录）', (profile) => {
  const matrix = matrixOf(profile);

  it('矩阵覆盖了发行目录里全部带提示词节的插件，且角色轴真的展开了', () => {
    const ids = matrix.promptPlugins.map((plugin) => plugin.id);
    expect(ids).toEqual(expect.arrayContaining([TEAM_PLUGIN_ID, SUBAGENT_PLUGIN_ID]));
    // 核心闭集：readOnly 一轴；deferredCapabilities 由角色推出（见文件头「延迟加载」）。
    // 再多出来的那一天，这张矩阵就得多一轴。
    expect([...PROMPT_FLAG_NAMES]).toEqual(['readOnly', 'deferredCapabilities']);
    expect(matrix.violations.cellCount).toBeGreaterThan(2 ** ids.length);
  });

  it('提示词里出现的每个 `xxx_yyy` 工具名都在那一格的工具表里', () => {
    expect(listed(matrix.violations.tools)).toEqual([]);
  });

  it('延迟格里留在系统提示词的节，提到的每个工具都在首步的工具表上', () => {
    expect(listed(matrix.violations.firstStep)).toEqual([]);
  });

  it('每个「见「X」那一节」引用的 X 都是那一格装配结果里的标题', () => {
    expect(listed(matrix.violations.sections)).toEqual([]);
  });

  it('没有任何 {{var}} 原样留在正文里，且每一格都装得出来', () => {
    expect(listed(matrix.violations.vars)).toEqual([]);
  });

  it('每一节的正文都扫不出内部词词表里的词', () => {
    expect(INTERNAL_JARGON_WORDS.length).toBeGreaterThan(0);
    const files = [...matrix.coreFiles, ...matrix.plugins.flatMap((plugin) => plugin.promptFiles)];
    const hits = files.flatMap((file) => {
      const body = file.text.replace(FRONTMATTER, '');
      const offset = file.text.length - body.length;
      return scanJargon(body).map((hit) => {
        const line = file.text.slice(0, offset + hit.index).split('\n').length;
        return `${path.relative(workspaceRoot, file.path)}:${String(line)} ${hit.word}`;
      });
    });
    expect(hits).toEqual([]);
  });
});
