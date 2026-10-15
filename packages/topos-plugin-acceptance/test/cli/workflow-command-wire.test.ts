import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { stageWorkspaceBundledPluginCatalog } from '@topos/plugin-runtime';
import { WORKFLOW_FILE_NAME, workflowRootOf } from '@topos/plugin-workflow/node';

import { runCli } from '@cli/cli.js';
import { makeHome, type TempHome } from '@cli-test/fixtures/agent-home.js';

let catalogRoot = '';
let withoutWorkflowRoot = '';
let home: TempHome;
const WORKFLOW_BODY = '---\ndescription: 走查\n---\n\n## 一步 [必经]\n正文\n';

async function stage(root: string, packages: readonly string[]): Promise<void> {
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: packages.map((packageName) => ({
          package: packageName,
          trusted: true,
          removable: false,
          nativeCapabilities: [],
        })),
      },
    },
  });
  const catalog = await stageWorkspaceBundledPluginCatalog(
    path.resolve(process.cwd(), '../..'),
    policy,
    'cli',
    root,
  );
  await writeFile(path.join(root, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
}

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-workflow-command-catalog-'));
  withoutWorkflowRoot = await mkdtemp(path.join(tmpdir(), 'topos-without-workflow-catalog-'));
  await stage(catalogRoot, ['@topos/plugin-work', '@topos/plugin-workflow']);
  await stage(withoutWorkflowRoot, ['@topos/plugin-work']);
  home = makeHome();
  const workflowDir = path.join(
    workflowRootOf(path.join(home.home, 'users', 'local', 'workspaces', 'default')),
    'review',
  );
  await mkdir(workflowDir, { recursive: true });
  await writeFile(path.join(workflowDir, WORKFLOW_FILE_NAME), WORKFLOW_BODY);
});

afterAll(async () => {
  await home.cleanup();
  await Promise.all([
    rm(catalogRoot, { recursive: true, force: true }),
    rm(withoutWorkflowRoot, { recursive: true, force: true }),
  ]);
});

async function invoke(
  argv: readonly string[],
  root: string,
  extraEnv: Readonly<Record<string, string>> = {},
): Promise<{ readonly code: number; readonly out: string[]; readonly err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(
    argv,
    { out: (line) => out.push(line), err: (line) => err.push(line) },
    { env: home.env({ TOPOS_PLUGIN_CATALOG_ROOT: root, ...extraEnv }) },
  );
  return { code, out, err };
}

describe('Workflow 插件命令经真实目录进入 CLI', () => {
  it('活跃插件从真实 catalog 贡献 list/show 命令与帮助摘要', async () => {
    const listed = await invoke(['workflow', 'list'], catalogRoot);
    const shown = await invoke(['workflow', 'show', 'review'], catalogRoot);
    const help = await invoke(['--help'], catalogRoot);

    expect(listed.code).toBe(0);
    expect(listed.out).toContain('review');
    expect(listed.err).toEqual([]);
    expect(shown).toEqual({ code: 0, out: [WORKFLOW_BODY.trimEnd()], err: [] });
    expect(help.out.join('\n')).toContain('topos workflow');
  });

  it('插件缺席或被禁用时命令与帮助同时消失', async () => {
    const absent = await invoke(['workflow', 'list'], withoutWorkflowRoot);
    const disabled = await invoke(['workflow', 'list'], catalogRoot, { TOPOS_WORKFLOW: '0' });
    const disabledHelp = await invoke(['--help'], catalogRoot, { TOPOS_WORKFLOW: '0' });

    expect([absent.code, disabled.code]).toEqual([2, 2]);
    expect(disabledHelp.out.join('\n')).not.toContain('topos workflow');
  });
});
