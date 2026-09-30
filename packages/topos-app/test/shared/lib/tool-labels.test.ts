/**
 * **运行时装了哪些工具，界面就得认得出哪些。**
 *
 * 认不出的工具原样显示标识（那条裁决是对的：硬造一个中文名比露出标识更糟）。但那是
 * 给**用户自己装的东西**留的后路，不该被运行时自带的工具用上——那边加一个工具、
 * 这边忘了给名字，界面上就出现一行 `artifact_publish`，而**没有任何地方会报错**。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

import { toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/**
 * 扫哪几棵源码树。
 *
 * **能力块外置之后，「模型看得见的那一套」不再只在 core 里**：`Skill` / `skill_install`
 * 住 `@topos/plugin-skill`，`work_*` 住 `@topos/plugin-work`，`artifact_*` 住
 * `@topos/plugin-artifact`……只扫 core 的 `src/tools` 的话，这条用例守的从二十几个
 * 工具缩成五个基础工具，而**缩水的那一刻一个字都不报**——它只是安静地变绿。
 * 实测：`Skill` 搬走之后 core 那棵树只剩 5 个名字，而 `skill_install` 这边根本
 * 没有中文名，用例照样绿到只剩那条"清单不是空的"。
 *
 * 插件目录按前缀枚举，再以各包 manifest 的 `declares.tools` 决定是否进入审计。这样既不
 * 抄包名清单，也不会把 contract/runtime/UI API 这类公共基础包误判成“扫空的业务插件”。
 * MCP 的远端动态工具与不声明模型工具的消息通道自然不入表，无需 App 再维护例外名单。
 */
function scanRoots(): readonly { readonly label: string; readonly dir: string }[] {
  const plugins = readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name.startsWith('topos-plugin-') &&
        pluginDeclaresTools(path.join(PACKAGES_DIR, entry.name, 'package.json')),
    )
    .map((entry) => ({ label: entry.name, dir: path.join(PACKAGES_DIR, entry.name, 'src') }));
  return [
    { label: 'core/tools', dir: path.join(PACKAGES_DIR, 'topos-core', 'src', 'tools') },
    // `ask_user` 不住 `src/tools/`——它是审批通道那一侧的工具，而界面照样要认得它。
    { label: 'core/security', dir: path.join(PACKAGES_DIR, 'topos-core', 'src', 'security') },
    { label: 'host/connectors', dir: path.join(PACKAGES_DIR, 'topos-host', 'src', 'connectors') },
    ...plugins,
  ];
}

function pluginDeclaresTools(packageJson: string): boolean {
  const manifest = JSON.parse(readFileSync(packageJson, 'utf8')) as {
    readonly toposPlugin?: { readonly declares?: { readonly tools?: readonly unknown[] } };
  };
  return (manifest.toposPlugin?.declares?.tools?.length ?? 0) > 0;
}

/** 一棵源码树里的全部 `.ts`（含子目录：插件把工具分散在 `src/tools/`、`src/artifact/` 等）。 */
function typeScriptFilesIn(dir: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...typeScriptFilesIn(full));
    } else if (entry.name.endsWith('.ts')) {
      found.push(full);
    }
  }
  return found;
}

/** 按对象结构排除执行者档案；保留工具方言等间接装配的名称，不能只认 Tool 字面量。 */
function literalToolNames(text: string): readonly string[] {
  const source = ts.createSourceFile('tools.ts', text, ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const fields = new Set(node.properties.map((property) => property.name?.getText(source)));
      const isAgentProfile = ['id', 'provider', 'command', 'enabled'].every((key) =>
        fields.has(key),
      );
      if (!isAgentProfile) {
        for (const property of node.properties) {
          if (
            ts.isPropertyAssignment(property) &&
            property.name.getText(source) === 'name' &&
            ts.isStringLiteral(property.initializer)
          ) {
            names.push(property.initializer.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

/**
 * 一棵源码树里**实际装得出来的工具名**。
 *
 * 不在这边另抄一份名单：抄下来的那份与实现漂移，只是把同一个问题挪了个地方。
 * 因此直接读源码，认三种写法：
 *
 *  - `export const X_TOOL_NAME = '…'`（`artifact_*` / `blob_read` / `Skill` 那几个）；
 *  - 工具对象字面量里的 `name: '…'`（`work_*` / `subagent_*` / `team_*` 那几批）；
 *  - **工厂调用的第一个实参** `createXxxTool('…'`（`Glob` / `Grep` 只有这一种写法——
 *    少认这一种，它俩就从判据里整个消失，而消失的那一刻不报错）。
 */
function toolNamesIn(dir: string): readonly string[] {
  const names = new Set<string>();
  // 工具名要么是 PascalCase 的那几个，要么是 snake_case；别的字符串是别的东西。
  const looksLikeToolName = (name: string): boolean =>
    /^[A-Z][a-zA-Z]*$/.test(name) || /^[a-z]+(_[a-z]+)+$/.test(name);
  for (const file of typeScriptFilesIn(dir)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/_TOOL_NAME = '([A-Za-z_]+)'/g)) {
      names.add(match[1] as string);
    }
    /*
     * **工具名写成常量、再由 `name:` 引用**的那一种（图像那两个包用的就是它）。
     *
     * 只认字面量会**漏**而不是红——那正是这条用例最该防的形态：漏掉一整棵源码树，
     * 判据静静缩水，而屏幕上那些工具照样显示成裸名加兜底扳手。实测就是这么发现
     * `image_generate` 在两张表里都没有条目的。
     *
     * 先收集被 `name:` 引用过的标识符，再回本文件找它的字面量定义——**不认任意
     * `const X = '…'`**，否则每个无关常量都会挤进判据，那是另一种方向的失真。
     */
    const referenced = new Set(
      [...text.matchAll(/\n\s+name: ([A-Z][A-Z0-9_]*),/g)].map((match) => match[1] as string),
    );
    for (const identifier of referenced) {
      const defined = text.match(new RegExp(`\\b${identifier} = '([A-Za-z][A-Za-z_]*)'`));
      const name = defined?.[1];
      if (name !== undefined && looksLikeToolName(name)) {
        names.add(name);
      }
    }
    for (const name of literalToolNames(text)) {
      if (looksLikeToolName(name)) {
        names.add(name);
      }
    }
    for (const pattern of [/Tool\(\s*'([A-Za-z][A-Za-z_]*)'/g]) {
      for (const match of text.matchAll(pattern)) {
        const name = match[1] as string;
        if (looksLikeToolName(name)) {
          names.add(name);
        }
      }
    }
  }
  return [...names].sort();
}

const NAMES_BY_ROOT: ReadonlyMap<string, readonly string[]> = new Map(
  scanRoots().map((root) => [root.label, toolNamesIn(root.dir)] as const),
);

const DEFAULT_TOOL_NAMES = [...new Set([...NAMES_BY_ROOT.values()].flat())].sort();

describe('内置工具的中文名', () => {
  it('扫描真实工具对象，不把外部档案名称当作工具', () => {
    const source = `
      const profiles = [{ id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true }];
      const tool = { name: 'real_tool', inputSchema: {}, execute() {} };
      const nested = { tool: { name: 'nested_tool', inputSchema: schema } };
      const dialect = { name: 'PowerShell', shell: 'powershell' };
    `;
    expect(literalToolNames(source)).toEqual(['real_tool', 'nested_tool', 'PowerShell']);
  });

  /**
   * **判据不是"总数够多"，是"每一棵声称要扫的源码树都真的交出了工具名"。**
   *
   * 总数门槛守不住这次真实发生的事：`Skill` 搬去插件包之后 core 那棵树从 6 个掉到
   * 5 个，而**插件那一侧压根没在扫**——总数看着"少了一个"，实际是少了二十几个。
   * 逐棵断言之后，两种"安静缩水"当场变红：目录前缀写错（插件那一整类扫空）、
   * 忘了递归进子目录（`artifact_*` 三个全住 `src/tools/`，那一棵直接归零）。
   *
   * **代价如实说**：只贡献提示词分节、不带工具表的插件是合法的
   * （`PLUGIN_CONTRIBUTIONS` 的 `'prompt-sections'` 正是为它留的），出现那么一个包时
   * 这条会红。那时的正确动作是在 `scanRoots()` 里把它排掉并写下理由——**红是要的**，
   * 因为另一条路是让"某一棵树静悄悄地一个都没扫到"永远不报。
   */
  it('每一棵源码树都真的交出了工具名——扫空一棵会让下面每条断言在那一整块上空转', () => {
    const empty = [...NAMES_BY_ROOT].filter(([, names]) => names.length === 0).map(([at]) => at);
    /*
     * **还要断"插件那一类真的枚举到了"**：前缀写错时 `scanRoots()` 直接返回零个插件根，
     * 于是"没有一棵是空的"恒真——一条恒真的断言比一条恒假的更糟。
     */
    const plugins = [...NAMES_BY_ROOT.keys()].filter((at) => at.startsWith('topos-plugin-'));

    expect({ empty, plugins: plugins.length > 0 }).toEqual({ empty: [], plugins: true });
  });

  it('每个都有中文名，没有一个漏成原样显示', () => {
    const missing = DEFAULT_TOOL_NAMES.filter((name) => toolLabelOf(name) === name);

    expect(missing).toEqual([]);
  });

  it('每个都有自己的图标与色调，没有一个落到兜底那把扳手', () => {
    const fallback = DEFAULT_TOOL_NAMES.filter((name) => toolIdentityOf(name).icon === 'wrench');

    expect(fallback).toEqual([]);
  });

  it('运行时发现的 MCP 工具显示服务器与远端工具名，并使用外部连接身份', () => {
    expect(toolLabelOf('mcp__github__create_issue')).toBe('MCP · github · create_issue');
    expect(toolIdentityOf('mcp__github__create_issue').icon).toBe('plug');
  });

  it('其他未知工具仍然原样显示——那条后路不能被这次收紧堵死', () => {
    expect(toolLabelOf('zoink_frobnicate')).toBe('zoink_frobnicate');
    expect(toolIdentityOf('zoink_frobnicate').icon).toBe('wrench');
  });
});
