import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pluginPackageDigest, stageWorkspaceBundledPluginCatalog } from '@topos/plugin-runtime';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import { artifactLibraryFor } from '@topos/plugin-artifact';

import { runCli } from '@cli/cli.js';
import { makeHome, type TempHome } from '@cli-test/fixtures/agent-home.js';

let artifactRoot = '';
let emptyRoot = '';
let failedRoot = '';
let home: TempHome;
let artifactId = '';
let outputRoot = '';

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

async function stageFailed(root: string): Promise<void> {
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: [
          {
            package: '@topos/plugin-artifact',
            trusted: true,
            removable: false,
            nativeCapabilities: [],
          },
        ],
      },
    },
  });
  const catalog = await stageWorkspaceBundledPluginCatalog(
    path.resolve(process.cwd(), '../..'),
    policy,
    'cli',
    root,
  );
  const entry = catalog.entries[0];
  if (entry === undefined) {
    throw new Error('Artifact catalog entry missing');
  }
  const packageRoot = path.join(root, entry.packageRoot);
  await writeFile(
    path.join(packageRoot, 'dist/plugin.js'),
    [
      'const command = Object.freeze({ async execute() { return 0; } });',
      'export default Object.freeze({',
      '  activate(registrar) {',
      "    registrar.register('cli-command', 'artifact', command);",
      "    registrar.register('cli-command', 'library', command);",
      "    throw new Error('activation-failed');",
      '  },',
      '});',
      '',
    ].join('\n'),
  );
  const digest = await pluginPackageDigest(packageRoot);
  const nextRoot = path.join(root, 'packages', entry.pluginKey, digest.slice('sha256:'.length));
  await rename(packageRoot, nextRoot);
  await writeFile(
    path.join(root, 'plugin-catalog.json'),
    `${JSON.stringify({
      ...catalog,
      entries: [{ ...entry, packageRoot: path.relative(root, nextRoot), digest }],
    })}\n`,
  );
}

beforeAll(async () => {
  artifactRoot = await mkdtemp(path.join(tmpdir(), 'topos-artifact-command-catalog-'));
  emptyRoot = await mkdtemp(path.join(tmpdir(), 'topos-artifact-command-empty-'));
  failedRoot = await mkdtemp(path.join(tmpdir(), 'topos-artifact-command-failed-'));
  await stage(artifactRoot, ['@topos/plugin-artifact']);
  await stage(emptyRoot, []);
  await stageFailed(failedRoot);
  home = makeHome();
  outputRoot = await mkdtemp(path.join(tmpdir(), 'topos-artifact-command-output-'));
  const runtime = createProcessContext({ home: home.home });
  const workspace = await openWorkspaceContext(runtime, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  try {
    artifactId = (
      await artifactLibraryFor(workspace).publish({
        name: 'wired/report.md',
        content: new TextEncoder().encode('真实目录纵切'),
        mediaType: 'text/markdown',
        origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
      })
    ).id;
  } finally {
    workspace.dispose();
    runtime.dispose();
  }
});

afterAll(async () => {
  await home.cleanup();
  await Promise.all([
    rm(artifactRoot, { recursive: true, force: true }),
    rm(emptyRoot, { recursive: true, force: true }),
    rm(failedRoot, { recursive: true, force: true }),
    rm(outputRoot, { recursive: true, force: true }),
  ]);
});

async function invoke(argv: readonly string[], root: string) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(
    argv,
    { out: (line) => out.push(line), err: (line) => err.push(line) },
    { env: home.env({ TOPOS_PLUGIN_CATALOG_ROOT: root }) },
  );
  return { code, out, err };
}

describe('Artifact 插件命令经真实目录进入 CLI', () => {
  it('manifest 声明与运行注册共同提供命令和动态帮助', async () => {
    const list = await invoke(['artifact', 'list'], artifactRoot);
    const show = await invoke(['artifact', 'show', artifactId], artifactRoot);
    const get = await invoke(['artifact', 'get', artifactId, '--out', outputRoot], artifactRoot);
    const library = await invoke(['library', '--search', 'report'], artifactRoot);
    const help = await invoke(['--help'], artifactRoot);

    expect(list.code).toBe(0);
    expect(list.out.join('\n')).toContain('wired/report.md');
    expect(show.code).toBe(0);
    expect(show.out.join('\n')).toContain(artifactId);
    expect(get.code).toBe(0);
    expect(library.code).toBe(0);
    expect(library.out.join('\n')).toContain('wired/report.md');
    expect(await readFile(path.join(outputRoot, 'wired/report.md'), 'utf8')).toBe('真实目录纵切');
    expect(list.err).toEqual([]);
    expect(help.out.join('\n')).toContain('topos artifact');
    expect(help.out.join('\n')).toContain('topos library');
  });

  /**
   * Artifact 是钉死插件：钉死项永远开启，部署方的环境键对它不起作用（用户裁决 2026-10-11，
   * design §23.27）。因此 `TOPOS_ARTIFACT=0` 时命令与帮助仍在；激活失败时两个命令与帮助都消失。
   */
  it('钉死插件不受环境键关闭；激活失败时两个命令与帮助都消失', async () => {
    const lockedOut: string[] = [];
    const lockedEnv = home.env({
      TOPOS_PLUGIN_CATALOG_ROOT: artifactRoot,
      TOPOS_ARTIFACT: '0',
    });
    const lockedArtifact = await runCli(
      ['artifact', 'list'],
      { out: (line) => lockedOut.push(line), err: () => undefined },
      { env: lockedEnv },
    );
    const lockedHelp = await runCli(
      ['--help'],
      { out: (line) => lockedOut.push(line), err: () => undefined },
      { env: lockedEnv },
    );
    const failedArtifact = await invoke(['artifact', 'list'], failedRoot);
    const failedLibrary = await invoke(['library'], failedRoot);
    const failedHelp = await invoke(['--help'], failedRoot);

    expect([lockedArtifact, lockedHelp]).toEqual([0, 0]);
    expect(lockedOut.join('\n')).toContain('topos artifact');
    expect([failedArtifact.code, failedLibrary.code, failedHelp.code]).toEqual([2, 2, 0]);
    expect(failedHelp.out.join('\n')).not.toContain('topos artifact');
    expect(failedHelp.out.join('\n')).not.toContain('topos library');
  });

  it('插件缺席时命令与帮助同时消失且不回退静态分派', async () => {
    const absent = await invoke(['artifact', 'list'], emptyRoot);
    const help = await invoke(['--help'], emptyRoot);

    expect(absent.code).toBe(2);
    expect(help.out.join('\n')).not.toContain('topos artifact');
    expect(help.out.join('\n')).not.toContain('topos library');
  });
});
