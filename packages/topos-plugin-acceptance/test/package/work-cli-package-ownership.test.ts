import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

interface TextFile {
  readonly path: string;
  readonly text: string;
}

const acceptanceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workspaceRoot = path.resolve(acceptanceRoot, '../..');
const cliRoot = path.resolve(acceptanceRoot, '../topos-cli');
const IGNORED_DIRS = new Set(['coverage', 'dist', 'node_modules']);
const TEXT_FILE = /\.(?:cjs|js|json|md|mjs|ts|tsx|ya?ml)$/u;
const WORK_IDENTITIES = [
  /@topos\/plugin-work(?![a-z0-9-])/u,
  /topos-plugin-work(?![a-z0-9-])/u,
  /ENV_KEYS\.work(?!space)/u,
  /TOPOS_WORK(?![A-Z0-9_])/u,
];

function textFilesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return IGNORED_DIRS.has(entry) ? [] : textFilesUnder(full);
    }
    return TEXT_FILE.test(entry) ? [full] : [];
  });
}

function workIdentityOffenders(files: readonly TextFile[]): readonly string[] {
  return files
    .filter((file) => WORK_IDENTITIES.some((identity) => identity.test(file.text)))
    .map((file) => file.path);
}

function cliLockImporterOf(lockfile: string): string {
  const marker = '  packages/topos-cli:\n';
  const start = lockfile.indexOf(marker);
  if (start < 0) {
    throw new Error('pnpm-lock.yaml 缺少 packages/topos-cli importer。');
  }
  const bodyStart = start + marker.length;
  const nextImporter = lockfile.indexOf('\n  packages/', bodyStart);
  return lockfile.slice(bodyStart, nextImporter < 0 ? undefined : nextImporter);
}

describe('Work 的 CLI 包静态所有权', () => {
  it('CLI 在 agent 起跑前等待通用插件附件 ready', () => {
    const body = readFileSync(path.join(cliRoot, 'src', 'commands', 'runtime-run-body.ts'), 'utf8');

    expect(body).not.toContain('readyWorkRuntime');
    expect(body).toMatch(
      /const agent = createAgent\(run, attachedConfig\);\s*await activePluginRun\.ready\(agent, attachedConfig\);\s*generation\.assertCurrent\(\);\s*const input = await materialized\.execution\.transformInput\(options\.session, options\.prompt\);\s*generation\.assertCurrent\(\);\s*outcome = await agent\.start/u,
    );
  });

  it('CLI 的 metadata、config、test 与 source 递归扫描为零', () => {
    const files = textFilesUnder(cliRoot).map((file) => ({
      path: path.relative(cliRoot, file),
      text: readFileSync(file, 'utf8'),
    }));

    expect(workIdentityOffenders(files)).toEqual([]);
    expect(
      workIdentityOffenders([
        {
          path: 'pnpm-lock.yaml#packages/topos-cli',
          text: cliLockImporterOf(readFileSync(path.join(workspaceRoot, 'pnpm-lock.yaml'), 'utf8')),
        },
      ]),
    ).toEqual([]);
  });

  it('审计能抓住包名、配置目录与宿主私有环境键，但不误伤 Workflow 或 Workspace', () => {
    expect(
      workIdentityOffenders([
        { path: 'package.json', text: '{"owner":"@topos/plugin-work"}' },
        { path: 'vitest.config.ts', text: '../topos-plugin-work/src/index.ts' },
        { path: 'config.ts', text: "work: 'TOPOS_WORK'" },
        { path: 'external-run.ts', text: 'capabilityEnabled(env, ENV_KEYS.work)' },
        { path: 'workflow.ts', text: "import '@topos/plugin-workflow';" },
        { path: 'workspace.ts', text: "const key = 'TOPOS_WORKSPACE';" },
      ]),
    ).toEqual(['package.json', 'vitest.config.ts', 'config.ts', 'external-run.ts']);
    expect(
      workIdentityOffenders([
        {
          path: 'pnpm-lock.yaml#packages/topos-cli',
          text: cliLockImporterOf(
            `importers:\n\n  packages/topos-cli:\n    dependencies:\n      '@topos/plugin-work':\n        specifier: workspace:*\n\n  packages/topos-core:\n    dependencies: {}`,
          ),
        },
      ]),
    ).toEqual(['pnpm-lock.yaml#packages/topos-cli']);
  });
});
