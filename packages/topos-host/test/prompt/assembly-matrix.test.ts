/**
 * 装配矩阵：桌面发行目录（`distribution/topos-plugin-bundles.json` 的 `desktop` profile）
 * 下，{每个带提示词节的插件 开 / 关} × {单人 / 团长 / 成员 / 子代理} × {只读 / 可写} ×
 * {动态标志 全真 / 全假}，每一格都用 core 真正的 `assemblePrompt` 装一遍系统提示词，然后
 * 断言三件事（design §一 原则 1 的机检）：
 *
 *  1. 提示词里每个反引号包着的 `xxx_yyy` 形工具名，都在这一格的工具表里；
 *  2. 每个「见「X」那一节」引用的 X，都是这一格装配结果里的一个标题；
 *  3. 没有任何 `{{var}}` 原样留在正文里。
 *
 * ## 为什么是静态矩阵，不是真起一次 agent
 *
 * 真装配要走 `runWiringOf` → `materializePluginRunContributions` → `createAgent`，而插件
 * 只能从**铺好的发行目录**（各包的 `dist/plugin.js`）激活——本仓的测试别名刻意把
 * `@topos/core` 指到 `src`，正是为了不让用例建立在一份过期的 `dist` 上；要真装配就得先
 * 全量构建，且角色切换（团长 / 成员 / 子代理）各要一套会话状态。代价是每一格数秒，
 * 矩阵上万格，做不起。
 *
 * 退一步：**正文与装配函数是真的，工具表与标志是按装配规则静态推出来的。**
 *  - 节：发行目录里每个插件的 `prompts/*.md`，经 `parsePromptSection` 解析、
 *    `assertOrderAllowed` 校区间，与运行时 `loadPromptSections` 同一条路；
 *  - 工具表：插件 `package.json` 的 `toposPlugin.declares.tools[].id`。运行时
 *    `materializedTool` 拒收任何不在这张表上的工具，因此它是工具表的**上界**，拿上界去
 *    做"引用的工具不存在"的判定只会漏不会误报；
 *  - 标志：`plugin.<id>` 随插件在场与否取值（`catalog-plugin-prompts.ts`），插件自己声明的
 *    动态标志在插件缺席时为假、在场时两种取值都跑；团队的三个角色标志由角色决定
 *    （`teamPromptFlags` 的真值表）。
 *
 * ## 矩阵为什么够
 *
 * 每一节的 `when` 只认**一个**标志（`section.ts` 的裁决：不做表达式求值），于是"某一节
 * 引用了一个不存在的工具"只取决于「这一节的插件在场」与「那件工具的插件缺席」两件事，
 * 与第三方无关。对带提示词节的插件取全幂集，再按 manifest 的 `requires` 剔掉装不出来的
 * 组合，这两件事的每一种搭配都被覆盖；不带提示词节的插件只会把工具表加宽，固定为
 * 缺席是最严的一格。
 *
 * ## 角色模型（与代码事实逐条对照，`teamPromptFlags` / `member.ts` / `child.ts`）
 *
 *  - 单人：`teamAdmin` = 团队插件在场（管理面只在没选团队时装）；其余团队标志假。
 *  - 团长：`teamLeader`；`teamAdmin` 假（管理面与团队互斥），`team_start` / `team_create` /
 *    `expert_create` 不装；`teamSubagent` = 子代理插件在场（`extensions[SUBAGENT_CONFIG_KEY]`）。
 *  - 成员：`teamMember`；`member.ts` 剔掉 `subagent_*` 与管理面三件套，并把
 *    `plugin.topos_plugin_subagent` 覆盖为假；`plugin.topos_plugin_work` 只在专家白名单含
 *    `work_*` 时为真——矩阵两种都跑（白名单没有时工作项工具也不在表上）。`subagentAsk`
 *    随 `...base` 继承，两种取值都跑。
 *  - 子代理：`child.ts` 删掉工作项那个键、不再派子代理，并把 `plugin.topos_plugin_work` /
 *    `plugin.topos_plugin_subagent` / `subagentAsk` 覆盖为假；团队标志按「父运行是单人」
 *    建模为假（父运行是团长时团队标志会顺着 `...base` 带下去，那是另一格，这里不建模）。
 *
 * ## 变量提供方
 *
 * 按「谁在场 / 哪个标志为真时提供哪些变量」建模（`VAR_PROVIDERS`）：团章四个随团队插件在场
 * （`teamPromptVars`），管理面两个随 `teamAdmin` 为真（`teamAdminPromptVars`），
 * `expertRoster` / `skillRoster` / `workflowRoster` 随各自插件在场（run contribution 的
 * `promptVars`）。名字抄自各插件导出的常量（`EXPERT_ROSTER_VAR` 等）而不是 import——
 * 本包不依赖任何插件包，矩阵用例也不该为此破例。**不从节里反推名单**：那样任何拼错的
 * `{{var}}` 都会自动"有人提供"，变异检验实测杀不死。
 *
 * 变异检验（2026-10-15，合并后的集成分支）：`69-team-member.md` 塞 `subagent_start` → 工具名
 * 那条红 `@ member`；`68-team-subagent.md` 的 `when` 改成 `teamLeader` → 红 `subagent_start @
 * leader`（子代理缺席那格）；`64-team-admin.md` 的 `{{teamAdminTeams}}` 拼错 → 「每格装得出来」
 * 红 `MISSING_VAR`；`50-work.md` 塞 `work_fly` → 红三行（solo / leader / member 含 work_*）。
 * 矩阵是静态的：改 `child.ts` / `member.ts` 的标志覆盖不会让它红，那两处的事实写在上面的
 * 角色模型里，改了代码要同步改这里。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BUILTIN_PROMPTS_DIR,
  PROMPT_FLAG_NAMES,
  PromptError,
  assemblePrompt,
  assertOrderAllowed,
  parsePromptSection,
  pluginPromptFlag,
  promptVarsOf,
  type PromptSection,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import { HOST_PROMPT_DIRS } from '@/prompts.js';

const require = createRequire(import.meta.url);
const { INTERNAL_JARGON_WORDS, scanJargon } =
  require('eslint-plugin-topos/internal-jargon-patterns.cjs') as {
    readonly INTERNAL_JARGON_WORDS: readonly string[];
    readonly scanJargon: (text: string) => readonly { index: number; word: string }[];
  };

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const workspaceRoot = path.resolve(packageRoot, '..', '..');
const PROFILE = 'desktop';

const WORK = '@topos/plugin-work';
const TEAM = '@topos/plugin-team';
const SUBAGENT = '@topos/plugin-subagent';
/** 团队的四个角色标志：由角色与在场集合决定取值，不进"动态标志两种取值都跑"那一轴。 */
const TEAM_ROLE_FLAGS = ['teamLeader', 'teamMember', 'teamAdmin', 'teamSubagent'] as const;
/** 子代理的「派发前确认」标志：派生子运行里被 `child.ts` 覆盖为假。 */
const SUBAGENT_ASK_FLAG = 'subagentAsk';
/**
 * 提示词变量的提供方：插件在场即提供；带 `flag` 的只在那个标志为真时提供。
 * 名字对应 `teamPromptVars` / `teamAdminPromptVars`（plugin-team `prompt.ts`）、
 * `EXPERT_ROSTER_VAR`（plugin-subagent `runtime.ts`）、`SKILL_ROSTER_VAR`（plugin-skill
 * `runtime.ts`）、`WORKFLOW_ROSTER_VAR`（plugin-workflow `plugin.ts`）。
 */
const VAR_PROVIDERS: readonly {
  readonly plugin: string;
  readonly flag?: string;
  readonly vars: readonly string[];
}[] = [
  { plugin: TEAM, vars: ['teamName', 'teamCharter', 'teamMemberCharter', 'teamMembers'] },
  { plugin: TEAM, flag: 'teamAdmin', vars: ['teamAdminTeams', 'teamAdminExperts'] },
  { plugin: SUBAGENT, vars: ['expertRoster'] },
  { plugin: '@topos/plugin-skill', vars: ['skillRoster'] },
  { plugin: '@topos/plugin-workflow', vars: ['workflowRoster'] },
];
/** 管理面三件套（`admin-tools.ts` 的 `TEAM_ADMIN_TOOL_NAMES`）。 */
const TEAM_ADMIN_TOOLS = new Set(['team_start', 'team_create', 'expert_create']);
/**
 * 反引号里形如 `xxx_yyy` 却**不是工具名**的参数名：只在它所属的那件工具在表上时放行。
 * 名单要短——一个参数名能进来，前提是它在工具 schema 里确实存在。
 */
const PARAMETER_OF_TOOL: Readonly<Record<string, string>> = { retry_of: 'subagent_start' };

const TOOL_REFERENCE = /`([a-z]+(?:_[a-z]+)+)`/gu;
const SECTION_REFERENCE = /「([^」]+)」那一节|见「([^」]+)」/gu;
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t]*$/gmu;
const FRONTMATTER_WHEN = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---/u;
const WHEN_FIELD = /^when:[ \t]*(!?)([A-Za-z_][A-Za-z0-9_.]*)/mu;

interface BundledPlugin {
  readonly id: string;
  readonly tools: readonly string[];
  readonly requires: readonly string[];
  readonly sections: readonly PromptSection[];
  /** 节的 `when` 引用的、由本插件自己声明的动态标志（不含 `plugin.*`、核心闭集与团队角色标志）。 */
  readonly dynamicFlags: readonly string[];
  readonly promptFiles: readonly { readonly path: string; readonly text: string }[];
}

type Role = 'solo' | 'leader' | 'member' | 'child';

interface Cell {
  readonly present: ReadonlySet<string>;
  readonly role: Role;
  /** 仅成员有意义：专家白名单里有没有 `work_*`（`member.ts` 据此决定工作项标志与工具）。 */
  readonly memberWork: boolean;
  readonly readOnly: boolean;
  readonly dynamic: boolean;
}

function markdownFilesOf(dir: string): readonly { readonly path: string; readonly text: string }[] {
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
  const block = FRONTMATTER_WHEN.exec(text)?.[1];
  const field = block === undefined ? null : WHEN_FIELD.exec(block);
  return field?.[2];
}

function manifestOf(dir: string): {
  readonly tools: readonly string[];
  readonly requires: readonly string[];
  readonly declaresPrompts: boolean;
} {
  const raw = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
    readonly toposPlugin: {
      readonly capability: { readonly requires: readonly string[] };
      readonly declares: {
        readonly tools: readonly { readonly id: string }[];
        readonly prompts: readonly unknown[];
      };
    };
  };
  return {
    tools: raw.toposPlugin.declares.tools.map((tool) => tool.id),
    requires: raw.toposPlugin.capability.requires,
    declaresPrompts: raw.toposPlugin.declares.prompts.length > 0,
  };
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
  const coreFlags: readonly string[] = PROMPT_FLAG_NAMES;
  const dynamicFlags = [
    ...new Set(
      promptFiles
        .map((file) => whenFlagOf(file.text))
        .filter(
          (flag): flag is string =>
            flag !== undefined &&
            !flag.startsWith('plugin.') &&
            !coreFlags.includes(flag) &&
            !(TEAM_ROLE_FLAGS as readonly string[]).includes(flag),
        ),
    ),
  ];
  return {
    id,
    tools: manifest.tools,
    requires: manifest.requires,
    sections,
    dynamicFlags,
    promptFiles,
  };
}

function profilePluginIds(): readonly string[] {
  const policy = JSON.parse(
    readFileSync(path.join(workspaceRoot, 'distribution', 'topos-plugin-bundles.json'), 'utf8'),
  ) as {
    readonly profiles: Readonly<
      Record<string, { readonly plugins: readonly { readonly package: string }[] }>
    >;
  };
  const profile = policy.profiles[PROFILE];
  if (profile === undefined) {
    throw new Error(`发行策略里没有 ${PROFILE} profile`);
  }
  return profile.plugins.map((plugin) => plugin.package);
}

function coreSections(): readonly PromptSection[] {
  const dirs = [BUILTIN_PROMPTS_DIR, ...HOST_PROMPT_DIRS.map((entry) => entry.dir)];
  return dirs.flatMap((dir) =>
    markdownFilesOf(dir).map((file) => parsePromptSection(file.path, file.text)),
  );
}

const plugins = profilePluginIds().map(bundledPluginOf);
const promptPlugins = plugins.filter((plugin) => plugin.sections.length > 0);
const pluginById = new Map(plugins.map((plugin) => [plugin.id, plugin]));
const allSections = [...coreSections(), ...plugins.flatMap((plugin) => plugin.sections)];

/** 带提示词节的插件取全幂集；其余插件固定缺席（见文件头「矩阵为什么够」）。 */
function* presentSets(): Generator<ReadonlySet<string>> {
  const ids = promptPlugins.map((plugin) => plugin.id);
  const total = 2 ** ids.length;
  for (let mask = 0; mask < total; mask += 1) {
    const present = new Set(ids.filter((_, index) => (mask & (1 << index)) !== 0));
    const satisfiable = [...present].every((id) =>
      (pluginById.get(id)?.requires ?? []).every((dependency) => present.has(dependency)),
    );
    if (satisfiable) {
      yield present;
    }
  }
}

function rolesOf(present: ReadonlySet<string>): readonly Role[] {
  return [
    'solo' as const,
    ...(present.has(TEAM) ? (['leader', 'member'] as const) : []),
    ...(present.has(SUBAGENT) ? (['child'] as const) : []),
  ];
}

function* cells(): Generator<Cell> {
  for (const present of presentSets()) {
    for (const role of rolesOf(present)) {
      for (const memberWork of role === 'member' ? [true, false] : [false]) {
        for (const readOnly of [false, true]) {
          for (const dynamic of [true, false]) {
            yield { present, role, memberWork, readOnly, dynamic };
          }
        }
      }
    }
  }
}

/** 派生运行（成员 / 子代理）在 `...base` 之上覆盖的那几枚标志。 */
function derivedRunOverrides(cell: Cell): Readonly<Record<string, boolean>> {
  if (cell.role === 'member') {
    return {
      [pluginPromptFlag(SUBAGENT)]: false,
      [pluginPromptFlag(WORK)]: cell.present.has(WORK) && cell.memberWork,
    };
  }
  if (cell.role === 'child') {
    return {
      [pluginPromptFlag(WORK)]: false,
      [pluginPromptFlag(SUBAGENT)]: false,
      [SUBAGENT_ASK_FLAG]: false,
    };
  }
  return {};
}

function flagsOf(cell: Cell): Readonly<Record<string, boolean>> {
  const flags: Record<string, boolean> = { readOnly: cell.readOnly };
  for (const plugin of plugins) {
    flags[pluginPromptFlag(plugin.id)] = cell.present.has(plugin.id);
    for (const flag of plugin.dynamicFlags) {
      flags[flag] = cell.present.has(plugin.id) && cell.dynamic;
    }
  }
  const team = cell.present.has(TEAM);
  flags.teamLeader = team && cell.role === 'leader';
  flags.teamMember = team && cell.role === 'member';
  flags.teamAdmin = team && cell.role === 'solo';
  flags.teamSubagent = team && cell.role === 'leader' && cell.present.has(SUBAGENT);
  return { ...flags, ...derivedRunOverrides(cell) };
}

function varsOf(
  cell: Cell,
  flags: Readonly<Record<string, boolean>>,
): Readonly<Record<string, string>> {
  const vars: Record<string, string> = {
    ...promptVarsOf({ workspaceRoot: '/workspace', env: {} }),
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

function toolTableOf(cell: Cell): ReadonlySet<string> {
  const table = new Set([...cell.present].flatMap((id) => pluginById.get(id)?.tools ?? []));
  const drop = (names: readonly string[]): void => {
    for (const name of names) {
      table.delete(name);
    }
  };
  if (cell.role === 'leader') {
    drop([...TEAM_ADMIN_TOOLS]);
  }
  if (cell.role === 'member') {
    drop([...TEAM_ADMIN_TOOLS, ...(pluginById.get(SUBAGENT)?.tools ?? [])]);
    if (!cell.memberWork) {
      drop(pluginById.get(WORK)?.tools ?? []);
    }
  }
  if (cell.role === 'child') {
    drop([...(pluginById.get(WORK)?.tools ?? []), ...(pluginById.get(SUBAGENT)?.tools ?? [])]);
  }
  return table;
}

function describeCell(cell: Cell): string {
  const present = [...cell.present].map((id) => id.replace(/^@topos\/plugin-/u, '')).sort();
  const role =
    cell.role === 'member' ? `member(${cell.memberWork ? '含' : '不含'} work_*)` : cell.role;
  return `[${present.join(',') || '无插件'} | ${role} | ${cell.readOnly ? '只读' : '可写'} | 动态标志${cell.dynamic ? '真' : '假'}]`;
}

interface Violations {
  readonly tools: Map<string, string>;
  readonly sections: Map<string, string>;
  readonly vars: Map<string, string>;
  cellCount: number;
}

/** 同一个名字按角色各记一次：成员与子代理缺的是不同的工具，合成一条就看不出来。 */
function checkTools(
  text: string,
  table: ReadonlySet<string>,
  cell: Cell,
  out: Map<string, string>,
) {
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

function checkSectionReferences(text: string, cell: string, out: Map<string, string>) {
  const headings = new Set([...text.matchAll(HEADING)].map((match) => (match[1] as string).trim()));
  for (const match of text.matchAll(SECTION_REFERENCE)) {
    const title = (match[1] ?? match[2]) as string;
    if (!headings.has(title) && !out.has(title)) {
      out.set(title, cell);
    }
  }
}

function assembleMatrix(): Violations {
  const out: Violations = { tools: new Map(), sections: new Map(), vars: new Map(), cellCount: 0 };
  for (const cell of cells()) {
    out.cellCount += 1;
    const label = describeCell(cell);
    let text: string;
    try {
      const flags = flagsOf(cell);
      text = assemblePrompt(allSections, { flags, vars: varsOf(cell, flags) }).text;
    } catch (error) {
      // 装不出来（MISSING_VAR / UNKNOWN_FLAG）也是一格的结论：记下来接着跑，不让一格炸掉整张矩阵。
      const code = error instanceof PromptError ? error.code : String(error);
      if (!out.vars.has(code)) {
        out.vars.set(code, `${label}：${error instanceof Error ? error.message : String(error)}`);
      }
      continue;
    }
    checkTools(text, toolTableOf(cell), cell, out.tools);
    checkSectionReferences(text, label, out.sections);
    if (text.includes('{{') && !out.vars.has('{{')) {
      out.vars.set('{{', label);
    }
  }
  return out;
}

function listed(map: ReadonlyMap<string, string>): readonly string[] {
  return [...map].map(([what, where]) => `${what} ← ${where}`).sort();
}

const matrix = assembleMatrix();

describe(`装配矩阵（${PROFILE} 发行目录）`, () => {
  it('矩阵覆盖了发行目录里全部带提示词节的插件，且每一格都装得出来', () => {
    expect(promptPlugins.map((plugin) => plugin.id)).toContain(WORK);
    expect(promptPlugins.map((plugin) => plugin.id)).toContain(TEAM);
    expect(promptPlugins.map((plugin) => plugin.id)).toContain(SUBAGENT);
    // 核心闭集只有 readOnly 一个标志；多出来的那一天，这张矩阵就得多一轴。
    expect([...PROMPT_FLAG_NAMES]).toEqual(['readOnly']);
    expect(matrix.cellCount).toBeGreaterThan(2 ** promptPlugins.length);
  });

  it('提示词里出现的每个 `xxx_yyy` 工具名都在那一格的工具表里', () => {
    expect(listed(matrix.tools)).toEqual([]);
  });

  it('每个「见「X」那一节」引用的 X 都是那一格装配结果里的标题', () => {
    expect(listed(matrix.sections)).toEqual([]);
  });

  it('没有任何 {{var}} 原样留在正文里，且每一格都装得出来', () => {
    expect(listed(matrix.vars)).toEqual([]);
  });
});

/**
 * 内部词闸的 md 那一半：ESLint 扫 `description:` 与 `toolFailure(`，这里扫进系统提示词的
 * 每一节正文（核心、宿主人格、发行目录里每个插件）。词表与 ESLint 规则共用同一份。
 */
describe('提示词节正文不含内部词', () => {
  it('词表来自 eslint-plugin-topos，不在本包另抄一份', () => {
    expect(INTERNAL_JARGON_WORDS.length).toBeGreaterThan(0);
  });

  it('每一节的正文都扫不出词表里的词', () => {
    const files = [
      ...[BUILTIN_PROMPTS_DIR, ...HOST_PROMPT_DIRS.map((entry) => entry.dir)].flatMap(
        markdownFilesOf,
      ),
      ...plugins.flatMap((plugin) => plugin.promptFiles),
    ];
    const hits = files.flatMap((file) => {
      const body = file.text.replace(FRONTMATTER_WHEN, '');
      const offset = file.text.length - body.length;
      return scanJargon(body).map((hit) => {
        const line = file.text.slice(0, offset + hit.index).split('\n').length;
        return `${path.relative(workspaceRoot, file.path)}:${String(line)} ${hit.word}`;
      });
    });
    expect(hits).toEqual([]);
  });
});
