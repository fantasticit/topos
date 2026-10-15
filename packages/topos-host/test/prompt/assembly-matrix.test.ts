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
 * ## 角色模型（与代码事实逐条对照）
 *
 *  - 单人：无团队标志；管理面在场（`teamAdmin`，`runtime.ts` 的 `teamAdminConfigOf`）。
 *  - 团长：`teamLeader`；design §1.1 裁决管理面与团队互斥，故 `teamAdmin` 为假、
 *    `team_start` / `team_create` / `expert_create` 不装。
 *  - 成员：`teamMember`；`member.ts` 剔掉 `subagent_*` 与管理面三件套，其余工具与团长同。
 *    注意 `plugin.topos_plugin_subagent` 这个标志**不随之变假**——它只问插件装没装。
 *  - 子代理：`child.ts` 从配置口袋里删掉工作项那个键（工作项工具随之消失），且不再派
 *    子代理；团队标志全假。
 *
 * 变异检验（2026-10-15）：往 `50-work.md` 塞一个不存在的 `work_fly` → 「工具名都在表里」
 * 那条多红四行（四个角色各一）；把 `69-team-member.md` 的 `when: teamMember` 删掉 →
 * 「每一格都装得出来」那条红（团队缺席时它照样渲染，`teamName` 没有提供方，`MISSING_VAR`）。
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
/** 团队的三个角色标志：由角色决定取值，不进"动态标志两种取值都跑"那一轴。 */
const TEAM_ROLE_FLAGS = ['teamLeader', 'teamMember', 'teamAdmin'] as const;
/** 管理面三件套（`admin-tools.ts` 的 `TEAM_ADMIN_TOOL_NAMES`）。 */
const TEAM_ADMIN_TOOLS = new Set(['team_start', 'team_create', 'expert_create']);
/**
 * 插件在运行贡献里递进来的提示词变量（`run-contribution.ts` / `runtime.ts` 的 `promptVars`）。
 * 节里引用了不在这张表上的变量，`assemblePrompt` 抛 `MISSING_VAR`——先核实提供方再登记。
 */
const PLUGIN_VARS: Readonly<Record<string, readonly string[]>> = {
  [TEAM]: ['teamName', 'teamCharter', 'teamMemberCharter', 'teamMembers'],
  [SUBAGENT]: ['expertRoster'],
  '@topos/plugin-skill': ['skillRoster'],
};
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
  /** 节的 `when` 引用的、由本插件自己声明的动态标志（不含 `plugin.*` 与核心闭集）。 */
  readonly dynamicFlags: readonly string[];
  readonly promptFiles: readonly { readonly path: string; readonly text: string }[];
}

type Role = 'solo' | 'leader' | 'member' | 'child';

interface Cell {
  readonly present: ReadonlySet<string>;
  readonly role: Role;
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
      for (const readOnly of [false, true]) {
        for (const dynamic of [true, false]) {
          yield { present, role, readOnly, dynamic };
        }
      }
    }
  }
}

function flagsOf(cell: Cell): Readonly<Record<string, boolean>> {
  const flags: Record<string, boolean> = { readOnly: cell.readOnly };
  for (const plugin of plugins) {
    flags[pluginPromptFlag(plugin.id)] = cell.present.has(plugin.id);
    for (const flag of plugin.dynamicFlags) {
      flags[flag] = cell.present.has(plugin.id) && cell.dynamic;
    }
  }
  if (cell.present.has(TEAM)) {
    flags.teamLeader = cell.role === 'leader';
    flags.teamMember = cell.role === 'member';
    flags.teamAdmin = cell.role === 'solo';
  } else {
    for (const flag of TEAM_ROLE_FLAGS) {
      flags[flag] = false;
    }
  }
  return flags;
}

function varsOf(cell: Cell): Readonly<Record<string, string>> {
  const vars: Record<string, string> = {
    ...promptVarsOf({ workspaceRoot: '/workspace', env: {} }),
  };
  for (const [owner, names] of Object.entries(PLUGIN_VARS)) {
    if (cell.present.has(owner)) {
      for (const name of names) {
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
  }
  if (cell.role === 'child') {
    drop([...(pluginById.get(WORK)?.tools ?? []), ...(pluginById.get(SUBAGENT)?.tools ?? [])]);
  }
  return table;
}

function describeCell(cell: Cell): string {
  const present = [...cell.present].map((id) => id.replace(/^@topos\/plugin-/u, '')).sort();
  return `[${present.join(',') || '无插件'} | ${cell.role} | ${cell.readOnly ? '只读' : '可写'} | 动态标志${cell.dynamic ? '真' : '假'}]`;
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
      text = assemblePrompt(allSections, { flags: flagsOf(cell), vars: varsOf(cell) }).text;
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
