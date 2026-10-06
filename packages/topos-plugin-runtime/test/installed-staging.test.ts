import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  discoverInstalledPlugins,
  startFilesystemPluginRuntimeHost,
  startPluginRuntimeHost,
} from '@/index.js';
import { directoryFsyncRequired, stageInstalledPackage } from '@/installed-staging.js';

const roots: string[] = [];

async function removeFixture(root: string): Promise<void> {
  try {
    await chmod(root, 0o755);
    for (const entry of await readdir(root, { withFileTypes: true })) {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        // eslint-disable-next-line no-await-in-loop -- 测试清理只处理本用例创建的只读树。
        await removeFixture(target);
      } else {
        // eslint-disable-next-line no-await-in-loop -- 测试清理只处理本用例创建的只读树。
        await chmod(target, 0o644);
      }
    }
  } catch {
    return;
  }
  await rm(root, { recursive: true, force: true });
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(removeFixture));
});

async function fixture(): Promise<{
  readonly root: string;
  readonly source: string;
  readonly objects: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-installed-stage-'));
  roots.push(root);
  const source = path.join(root, 'installed', 'fixture');
  const objects = path.join(root, 'objects');
  await mkdir(path.join(source, 'dist'), { recursive: true });
  await writeFile(path.join(source, 'dist', 'plugin.js'), 'export const sentinel = "staged";\n');
  await writeFile(path.join(source, 'resource.txt'), 'staged-resource\n');
  await writeFile(
    path.join(source, 'package.json'),
    JSON.stringify({
      name: '@fixture/staged',
      version: '1.0.0',
      type: 'module',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'staged',
          title: '暂存夹具',
          description: '验证不可变安装对象。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          expertPackageMigrations: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
  return { root, source, objects };
}

async function writable(file: string): Promise<void> {
  await chmod(path.dirname(file), 0o755);
  await chmod(file, 0o644);
}

async function stageInChild(
  source: string,
  objects: string,
  killBeforeSeal = false,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
  const moduleUrl = pathToFileURL(path.resolve('src/installed-staging.ts')).href;
  const options = killBeforeSeal ? '{ afterPublishBeforeSeal() { process.exit(86); } }' : '{}';
  const script = `const { stageInstalledPackage } = await import(${JSON.stringify(moduleUrl)}); const value = await stageInstalledPackage(${JSON.stringify(source)}, ${JSON.stringify(objects)}, ${options}); process.stdout.write(JSON.stringify(value));`;
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '--eval', script],
    {
      cwd: path.resolve('.'),
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk;
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { code, stdout, stderr };
}

describe('installed content-addressed staging', () => {
  it('复制期间 source 变化时拒绝发布候选', async () => {
    const one = await fixture();

    await expect(
      stageInstalledPackage(one.source, one.objects, {
        async afterSourceDigest() {
          await writeFile(
            path.join(one.source, 'dist', 'plugin.js'),
            'export const changed = true;\n',
          );
        },
      }),
    ).rejects.toMatchObject({
      code: 'PLUGIN_SOURCE_CHANGED_DURING_STAGE',
    });
    await expect(readdir(path.join(one.objects, 'sha256'))).resolves.toEqual([]);
  });

  it('复制结果与复制后 source 任一发生变化都拒绝发布', async () => {
    const copied = await fixture();
    await expect(
      stageInstalledPackage(copied.source, copied.objects, {
        async afterCopy(packageRoot) {
          await writeFile(
            path.join(packageRoot, 'dist', 'plugin.js'),
            'export const corrupt = true;\n',
          );
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_SOURCE_CHANGED_DURING_STAGE' });

    const source = await fixture();
    await expect(
      stageInstalledPackage(source.source, source.objects, {
        async afterCopiedDigest() {
          await writeFile(path.join(source.source, 'resource.txt'), 'changed-after-copy\n');
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_SOURCE_CHANGED_DURING_STAGE' });
  });

  it.each([
    ['symlink', async (source: string) => symlink('../outside.js', path.join(source, 'link.js'))],
    [
      'hardlink',
      async (source: string) => {
        await link(path.join(source, 'resource.txt'), path.join(source, 'resource-alias.txt'));
      },
    ],
  ])('%s 不得进入 staged object', async (_kind, prepare) => {
    const one = await fixture();
    await prepare(one.source);

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toMatchObject({
      code: 'PLUGIN_STAGE_UNSAFE_ENTRY',
    });
  });

  it('既有同 digest object 内容不符时 fail-closed 且不覆盖', async () => {
    const one = await fixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    const entry = path.join(staged.packageRoot, 'dist', 'plugin.js');
    await writable(entry);
    await writeFile(entry, 'export const tampered = true;\n');

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toMatchObject({
      code: 'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    });
    await expect(readFile(entry, 'utf8')).resolves.toContain('tampered');

    const alias = await fixture();
    const aliased = await stageInstalledPackage(alias.source, alias.objects);
    const resource = path.join(aliased.packageRoot, 'resource.txt');
    const external = path.join(alias.root, 'external-resource.txt');
    await writable(resource);
    await rm(resource);
    await writeFile(external, 'staged-resource\n');
    await link(external, resource);
    await expect(stageInstalledPackage(alias.source, alias.objects)).rejects.toMatchObject({
      code: 'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    });
  });

  it('既有 committed seal 含未声明字段时拒绝复用对象', async () => {
    const one = await fixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    const seal = path.join(path.dirname(staged.packageRoot), 'COMMITTED.json');
    await writable(seal);
    await writeFile(
      seal,
      JSON.stringify({ version: 1, digest: staged.digest, executableEntry: 'dist/plugin.js' }),
    );

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toMatchObject({
      code: 'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    });
  });

  it('v1 reader 在 closure 与 receipt 尚未复验前拒绝复用 v2 对象', async () => {
    const one = await fixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    const seal = path.join(path.dirname(staged.packageRoot), 'COMMITTED.json');
    await writable(seal);
    await writeFile(
      seal,
      JSON.stringify({
        version: 2,
        algorithm: 'topos.installed-object.v2',
        objectDigest: staged.digest,
        rootPackageDigest: staged.digest,
        closureDigest: staged.digest,
        resolutionReceiptDigest: staged.digest,
        target: {
          platform: process.platform,
          arch: process.arch,
          nodeVersion: process.versions.node,
          modulesAbi: process.versions.modules,
        },
      }),
    );

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toMatchObject({
      code: 'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    });
  });

  it('source 删除或修改后 manifest、entry 与资源仍来自同一 committed object', async () => {
    const one = await fixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    await rm(one.source, { recursive: true });

    await expect(
      readFile(path.join(staged.packageRoot, 'package.json'), 'utf8'),
    ).resolves.toContain('@fixture/staged');
    await expect(
      readFile(path.join(staged.packageRoot, 'dist', 'plugin.js'), 'utf8'),
    ).resolves.toContain('sentinel = "staged"');
    await expect(readFile(path.join(staged.packageRoot, 'resource.txt'), 'utf8')).resolves.toBe(
      'staged-resource\n',
    );
    await expect(
      readFile(path.join(path.dirname(staged.packageRoot), 'COMMITTED.json'), 'utf8'),
    ).resolves.toContain(staged.digest);
  });

  it('封存移除写权限但保留 packaged executable 的执行位，并明确 Windows 目录 fsync 降级', async () => {
    const one = await fixture();
    const executable = path.join(one.source, 'dist', 'companion');
    await writeFile(executable, '#!/bin/sh\nexit 0\n');
    await chmod(executable, 0o755);

    const staged = await stageInstalledPackage(one.source, one.objects);
    expect((await stat(path.join(staged.packageRoot, 'dist', 'companion'))).mode & 0o777).toBe(
      0o555,
    );
    expect(directoryFsyncRequired('win32')).toBe(false);
    expect(directoryFsyncRequired('darwin')).toBe(true);
    await expect(stageInstalledPackage(one.source, one.objects)).resolves.toEqual(staged);
    await expect(
      stageInstalledPackage(one.source, one.objects, {
        async afterSourceDigest() {
          await chmod(executable, 0o644);
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_SOURCE_CHANGED_DURING_STAGE' });
  });

  it('rename 后 seal 前失败可恢复，且无 seal object 不可作为命中返回', async () => {
    const one = await fixture();
    await expect(
      stageInstalledPackage(one.source, one.objects, {
        afterPublishBeforeSeal() {
          throw new Error('KILL_AFTER_RENAME');
        },
      }),
    ).rejects.toThrow('KILL_AFTER_RENAME');

    const recovered = await stageInstalledPackage(one.source, one.objects);
    await expect(
      readFile(path.join(path.dirname(recovered.packageRoot), 'COMMITTED.json'), 'utf8'),
    ).resolves.toContain(recovered.digest);
  });

  it('两个进程只发布一个 committed object，发布者异常退出后可由下一进程恢复', async () => {
    const one = await fixture();
    const [left, right] = await Promise.all([
      stageInChild(one.source, one.objects),
      stageInChild(one.source, one.objects),
    ]);
    expect({ left, right }).toMatchObject({ left: { code: 0 }, right: { code: 0 } });
    expect(JSON.parse(left.stdout)).toEqual(JSON.parse(right.stdout));
    expect(await readdir(path.join(one.objects, 'sha256'))).toHaveLength(1);

    const second = await fixture();
    const killed = await stageInChild(second.source, second.objects, true);
    expect(killed.code).toBe(86);
    const recovered = await stageInstalledPackage(second.source, second.objects);
    await expect(
      readFile(path.join(path.dirname(recovered.packageRoot), 'COMMITTED.json'), 'utf8'),
    ).resolves.toContain(recovered.digest);
  });

  it('Filesystem Host 只发现 staged root，source 变化后仍保持 approval-required 且零 load', async () => {
    const one = await fixture();
    const importModule = vi.fn(async () => ({ activate() {} }));
    const runtime = await startFilesystemPluginRuntimeHost({
      installedRoot: path.dirname(one.source),
      installedObjectRoot: one.objects,
      installedImportModule: importModule,
    });
    const catalog = runtime.catalog[0];
    await writeFile(
      path.join(one.source, 'dist', 'plugin.js'),
      'throw new Error("SOURCE_CHANGED");\n',
    );

    expect(catalog).toMatchObject({
      source: 'installed',
      state: 'approval-required',
      code: 'PLUGIN_APPROVAL_REQUIRED',
    });
    expect(catalog?.packageRoot.startsWith(one.objects)).toBe(true);
    expect(catalog?.packageRoot.startsWith(path.dirname(one.source))).toBe(false);
    expect(JSON.stringify(catalog)).not.toContain(one.source);
    expect(Reflect.ownKeys(catalog ?? {})).not.toEqual(
      expect.arrayContaining(['load', 'loadMigration', 'loadCompat']),
    );
    expect(importModule).not.toHaveBeenCalled();
    await runtime.setEnabledPluginIds(new Set(['@fixture/staged']));
    expect(importModule).not.toHaveBeenCalled();
    await runtime.revoke();
  });

  it('其余公开 discovery 与 host API 也不能从 mutable source 取得 loader', async () => {
    const one = await fixture();
    const installedRoot = path.dirname(one.source);
    const importModule = vi.fn(async () => ({ activate() {} }));
    const observed = await discoverInstalledPlugins(installedRoot, { importModule });
    const observedCandidate = observed.candidates[0];
    expect(observedCandidate).toBeDefined();
    expect(
      Reflect.ownKeys(observedCandidate ?? {}).filter(
        (key) => typeof Reflect.get(observedCandidate ?? {}, key) === 'function',
      ),
    ).toEqual([]);

    const runtime = await startPluginRuntimeHost({
      installedRoot,
      installedImportModule: importModule,
      beforeActivation: async () => {
        await writeFile(
          path.join(one.source, 'dist', 'plugin.js'),
          'throw new Error("REPLACED");\n',
        );
        return [];
      },
    });
    await runtime.setEnabledPluginIds(new Set(['@fixture/staged']));

    expect(runtime.catalog[0]).toMatchObject({
      state: 'approval-required',
      packageRoot: expect.stringContaining(`${path.basename(installedRoot)}.objects`),
    });
    expect(Reflect.ownKeys(runtime.catalog[0] ?? {})).not.toEqual(
      expect.arrayContaining(['load', 'loadMigration', 'loadCompat']),
    );
    expect(importModule).not.toHaveBeenCalled();
    await runtime.revoke();
  });
});
