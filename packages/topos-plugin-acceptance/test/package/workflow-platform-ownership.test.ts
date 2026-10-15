/**
 * Workflow 归 owner 的平台门禁（硬切 C7）。
 *
 * 前几轮各平台包里各留着一份「我不再拥有 Workflow 的什么」的自检；那几份自检本身就是
 * 平台包里的 Workflow 领域字节，于是 C7 把它们收到这里，平台包整树回到零。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { AGENT_ICON_KEYS } from '@topos/ui/shared/lib/agent-identity.js';

const workspaceRoot = path.resolve(process.cwd(), '../..');
const packagesRoot = path.join(workspaceRoot, 'packages');
const cliRoot = path.join(packagesRoot, 'topos-cli');
const hostRoot = path.join(packagesRoot, 'topos-host');
const appSource = path.join(packagesRoot, 'topos-app', 'src');
const workflowPackage = '@topos/plugin-workflow';
const workflowDirectory = 'topos-plugin-workflow';
const PLATFORM_PACKAGES = ['topos-core', 'topos-host', 'topos-app', 'topos-cli', 'topos-desktop'];

interface SourceFile {
  readonly path: string;
  readonly text: string;
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', '.turbo', 'target']);
/**
 * 桌面构建写出的 gitignore 产物：plugin-catalog 是官方插件包的逐字节暂存（本来就含
 * Workflow 包），gen 是 tauri-build 生成的权限 schema。二者都不是平台源码；
 * `platform-plugin-ownership.test.ts` 对它们同样豁免。
 */
const GENERATED_ROOTS = new Set(
  ['plugin-catalog', 'gen'].map((name) =>
    path.join(packagesRoot, 'topos-desktop', 'src-tauri', name),
  ),
);

function filesUnder(dir: string, pattern: RegExp): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) || GENERATED_ROOTS.has(target)
        ? []
        : filesUnder(target, pattern);
    }
    return entry.isFile() && pattern.test(entry.name) ? [target] : [];
  });
}

function sourcesUnder(entry: string, pattern = /\.tsx?$/u): readonly SourceFile[] {
  if (!existsSync(entry)) {
    return [];
  }
  const files = pattern.test(entry) ? [entry] : filesUnder(entry, pattern);
  return files.map((file) => ({
    path: path.relative(workspaceRoot, file),
    text: readFileSync(file, 'utf8'),
  }));
}

function offendersOf(sources: readonly SourceFile[], forbidden: RegExp): readonly string[] {
  return sources.filter((source) => forbidden.test(source.text)).map((source) => source.path);
}

describe('Workflow 运行装配归插件 owner', () => {
  it('CLI 拼装层不再手工物化 source、配置、工具或提示词标志', () => {
    const wiring = readFileSync(
      path.join(cliRoot, 'src', 'commands', 'runtime-plugin-wiring.ts'),
      'utf8',
    );

    for (const forbidden of [
      'WORKFLOW_CONFIG_KEY',
      'WORKFLOW_PROMPT_FLAG',
      'workflowToolExtension',
      'createNodeWorkflowSource',
      'workflowExtensionConfig',
    ]) {
      expect(wiring).not.toContain(forbidden);
    }
  });

  it('CLI 运行时与测试清单都不再携带 Workflow owner 包', () => {
    const manifest = JSON.parse(readFileSync(path.join(cliRoot, 'package.json'), 'utf8')) as {
      readonly dependencies?: Readonly<Record<string, string>>;
      readonly devDependencies?: Readonly<Record<string, string>>;
    };

    expect(manifest.dependencies).not.toHaveProperty(workflowPackage);
    expect(manifest.devDependencies).not.toHaveProperty(workflowPackage);
  });

  it('CLI 测试配置不再为 Workflow owner 保留专用 alias', () => {
    const vitest = readFileSync(path.join(cliRoot, 'vitest.config.ts'), 'utf8');

    expect(vitest).not.toContain(`'${workflowPackage}'`);
    expect(vitest).not.toContain(`'${workflowPackage}/node'`);
    expect(vitest).not.toContain(workflowDirectory);
  });

  it('CLI 命令树不保留 Workflow 命令语法、行为或 fallback', () => {
    const commands = path.join(cliRoot, 'src', 'commands');
    const legacyOwners = ['workflow.ts', 'workflow-command.ts', 'workflow-args.ts'].filter((file) =>
      existsSync(path.join(commands, file)),
    );
    const forbidden =
      /\bworkflowCommand\b|\bparseWorkflowTemplate\b|\bformatWorkflowDiagnostics\b|\btoWorkflowDiagnostic\b|\bWORKFLOW_FILE_NAME\b|\bpaths\.workflows\b|\blook-first\.md\b|kind\s*:\s*['"]workflow['"]|['"]expert['"]\s*\|\s*['"]workflow['"]|command\.kind\s*===\s*['"]workflow['"]/u;

    expect({ legacyOwners, offenders: offendersOf(sourcesUnder(commands), forbidden) }).toEqual({
      legacyOwners: [],
      offenders: [],
    });
  });

  it('Host 拼装层与生产树不再拥有 Workflow 物化、控制路由、路径或写入实现', () => {
    const wiring = readFileSync(path.join(hostRoot, 'src', 'run-wiring.ts'), 'utf8');
    for (const forbidden of [
      'WORKFLOW_CONFIG_KEY',
      'WORKFLOW_PROMPT_FLAG',
      'workflowToolExtension',
      'createNodeWorkflowSource',
      "enabled.has('workflow')",
    ]) {
      expect(wiring).not.toContain(forbidden);
    }

    expect(
      offendersOf(
        sourcesUnder(path.join(hostRoot, 'src')),
        /workflow\.(?:list|read|write)|WORKFLOW_FILE_NAME|writeWorkflow|workflowPath|paths\.workflows/u,
      ),
    ).toEqual([]);
  });

  it('App 不再静态拥有 Workflow 行分类、catalog、RPC、状态投影或页面语义', () => {
    expect(
      offendersOf(
        sourcesUnder(path.join(appSource, 'features', 'conversation')),
        /(['"])workflow\1/u,
      ),
    ).toEqual([]);
    expect(
      offendersOf(
        sourcesUnder(appSource, /\.(?:css|tsx?)$/u),
        /workflow\.(?:list|read|write|remove)|\bworkflows\b/u,
      ),
    ).toEqual([]);
  });
});

describe('共享 UI 不把 Workflow 当成一种转录行', () => {
  it('过程类别表不含 workflow，身份派生不为 workflow 行保留分支', () => {
    const identity = readFileSync(
      path.join(packagesRoot, 'topos-ui', 'src', 'shared', 'lib', 'agent-identity.ts'),
      'utf8',
    );

    const names = readFileSync(
      path.join(packagesRoot, 'topos-ui', 'src', 'shared', 'lib', 'process-names.ts'),
      'utf8',
    );

    expect(names.includes('workflow')).toBe(false);
    expect(identity.includes("row.kind === 'workflow'")).toBe(false);
  });
});

describe('Workflow 工具摘要归 owner 声明（C7 / G2 U4）', () => {
  it('五平台整树不按 Workflow 工具名、包名或环境门闩点名', () => {
    const sources = PLATFORM_PACKAGES.flatMap((name) =>
      sourcesUnder(path.join(packagesRoot, name), /\.(?:tsx?|cjs|mjs|css|json|rs|toml)$/u),
    );

    expect(
      offendersOf(
        sources,
        /workflow_(?:load|start|list)|@topos\/plugin-workflow(?![a-z0-9-])|TOPOS_WORKFLOW/u,
      ),
    ).toEqual([]);
  });

  it('owner manifest 声明的工具图标都在共享 UI 的图标闭集里', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(packagesRoot, workflowDirectory, 'package.json'), 'utf8'),
    ) as {
      readonly toposPlugin: {
        readonly declares: { readonly tools: readonly { readonly icon?: { name: string } }[] };
      };
    };
    const icons = manifest.toposPlugin.declares.tools.flatMap((tool) =>
      tool.icon === undefined ? [] : [tool.icon.name],
    );

    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect(AGENT_ICON_KEYS).toContain(icon);
    }
  });
});
