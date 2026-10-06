import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { encodeInstalledObjectSeal, parseInstalledObjectSeal } from '@/installed-object-format.js';
import {
  encodeInstalledResolutionReceipt,
  parseInstalledResolutionReceipt,
} from '@/installed-resolution-receipt.js';
import { stageInstalledPackage } from '@/installed-staging.js';

const roots: string[] = [];

async function removeFixture(root: string): Promise<void> {
  try {
    await chmod(root, 0o755);
    for (const entry of await readdir(root, { withFileTypes: true })) {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        // eslint-disable-next-line no-await-in-loop -- 测试清理仅处理本用例创建的只读对象。
        await removeFixture(target);
      } else {
        // eslint-disable-next-line no-await-in-loop -- 测试清理仅处理本用例创建的只读对象。
        await chmod(target, 0o644);
      }
    }
  } catch {
    return;
  }
  await rm(root, { recursive: true, force: true });
}

afterEach(async () => Promise.all(roots.splice(0).map(removeFixture)));

async function packageOf(
  root: string,
  name: string,
  manifest: Record<string, unknown> = {},
): Promise<void> {
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'index.js'), `export const owner = ${JSON.stringify(name)};\n`);
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', type: 'module', main: 'index.js', ...manifest }),
  );
}

async function graphFixture(): Promise<{
  readonly root: string;
  readonly source: string;
  readonly objects: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-installed-closure-'));
  roots.push(root);
  const source = path.join(root, 'installed', 'fixture');
  const objects = path.join(root, 'objects');
  await packageOf(source, '@fixture/plugin', {
    dependencies: { alpha: '^1.0.0', shared: '^1.0.0' },
    optionalDependencies: { absent: '*', excluded: '*' },
    peerDependencies: { peer: '~1.0.0' },
  });
  const alpha = path.join(source, 'node_modules', 'alpha');
  await packageOf(alpha, 'alpha', { dependencies: { shared: '2.0.0' } });
  await packageOf(path.join(alpha, 'node_modules', 'shared'), 'shared', { version: '2.0.0' });
  await packageOf(path.join(source, 'node_modules', 'shared'), 'shared');
  await packageOf(path.join(source, 'node_modules', 'peer'), 'peer');
  await packageOf(path.join(source, 'node_modules', 'excluded'), 'excluded', {
    os: [`!${process.platform}`],
  });
  return { root, source, objects };
}

describe('installed dependency closure', () => {
  it('封存 dependency、peer、optional omission 与嵌套多版本图，并生成有限 resolution domain', async () => {
    const one = await graphFixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    const objectRoot = path.dirname(staged.packageRoot);
    const seal = parseInstalledObjectSeal(
      await readFile(path.join(objectRoot, 'COMMITTED.json'), 'utf8'),
    );
    const receipt = parseInstalledResolutionReceipt(
      await readFile(path.join(objectRoot, 'RESOLUTION.json'), 'utf8'),
    );

    expect(seal.version).toBe(2);
    expect(receipt.packages.map((item) => item.name).sort()).toEqual([
      '@fixture/plugin',
      'alpha',
      'peer',
      'shared',
      'shared',
    ]);
    expect(receipt.dependencyEdges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dependencyName: 'alpha', kind: 'dependency' }),
        expect.objectContaining({ dependencyName: 'peer', kind: 'peer' }),
        expect.objectContaining({
          dependencyName: 'absent',
          kind: 'optional',
          omitted: 'not-installed',
        }),
        expect.objectContaining({
          dependencyName: 'excluded',
          kind: 'optional',
          omitted: 'target-mismatch',
        }),
      ]),
    );
    expect(receipt.resolutions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ specifier: 'alpha', mode: 'import' }),
        expect.objectContaining({ specifier: 'peer', mode: 'require' }),
      ]),
    );
    await expect(readdir(path.join(staged.packageRoot, 'node_modules'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('required dependency 不得从 installation snapshot 的父 node_modules 回退', async () => {
    const one = await graphFixture();
    await packageOf(path.join(one.root, 'installed', 'node_modules', 'outside'), 'outside');
    const manifestPath = path.join(one.source, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    await writeFile(manifestPath, JSON.stringify({ ...manifest, dependencies: { outside: '*' } }));

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toThrow(
      'Required dependency outside is not installed',
    );
  });

  it('依赖 payload 在 graph capture 后变化时拒绝发布', async () => {
    const one = await graphFixture();
    const dependencyEntry = path.join(one.source, 'node_modules', 'alpha', 'index.js');

    await expect(
      stageInstalledPackage(one.source, one.objects, {
        async afterSourceDigest() {
          await writeFile(dependencyEntry, 'export const changed = true;\n');
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_SOURCE_CHANGED_DURING_STAGE' });
  });

  it('依赖版本不满足声明范围时 fail-closed，包括 caret 零主版本语义', async () => {
    const one = await graphFixture();
    const manifestPath = path.join(one.source, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    await writeFile(
      manifestPath,
      JSON.stringify({ ...manifest, dependencies: { alpha: '^0.1.0' } }),
    );
    const dependencyManifest = path.join(one.source, 'node_modules', 'alpha', 'package.json');
    await writeFile(
      dependencyManifest,
      JSON.stringify({ name: 'alpha', version: '0.2.0', type: 'module', main: 'index.js' }),
    );

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toThrow(
      'does not satisfy ^0.1.0',
    );
  });

  it('receipt bytes 被替换后既有 object 必须 fail-closed', async () => {
    const one = await graphFixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    const objectRoot = path.dirname(staged.packageRoot);
    const receiptPath = path.join(objectRoot, 'RESOLUTION.json');
    await chmod(objectRoot, 0o755);
    await chmod(receiptPath, 0o644);
    await writeFile(receiptPath, `${await readFile(receiptPath, 'utf8')}\n`);

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toMatchObject({
      code: 'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    });
  });

  it('receipt 被替换为另一份合法 canonical bytes 时仍受 seal digest 约束', async () => {
    const one = await graphFixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    const objectRoot = path.dirname(staged.packageRoot);
    const receiptPath = path.join(objectRoot, 'RESOLUTION.json');
    const receipt = parseInstalledResolutionReceipt(await readFile(receiptPath, 'utf8'));
    await chmod(objectRoot, 0o755);
    await chmod(receiptPath, 0o644);
    await writeFile(
      receiptPath,
      encodeInstalledResolutionReceipt({ ...receipt, builtins: ['node:fs'] }),
    );

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toMatchObject({
      code: 'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    });
  });

  it('object root 出现 receipt 未声明文件时拒绝复用', async () => {
    const one = await graphFixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    const objectRoot = path.dirname(staged.packageRoot);
    await chmod(objectRoot, 0o755);
    await writeFile(path.join(objectRoot, 'undeclared.json'), '{}');

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toMatchObject({
      code: 'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    });
  });

  it('seal target 与 receipt target 不一致时拒绝复用', async () => {
    const one = await graphFixture();
    const staged = await stageInstalledPackage(one.source, one.objects);
    const objectRoot = path.dirname(staged.packageRoot);
    const sealPath = path.join(objectRoot, 'COMMITTED.json');
    const seal = parseInstalledObjectSeal(await readFile(sealPath, 'utf8'));
    expect(seal.version).toBe(2);
    if (seal.version !== 2) {
      throw new Error('expected v2 seal');
    }
    await chmod(objectRoot, 0o755);
    await chmod(sealPath, 0o644);
    await writeFile(
      sealPath,
      encodeInstalledObjectSeal({
        ...seal,
        target: { ...seal.target, arch: `${seal.target.arch}-changed` },
      }),
    );

    await expect(stageInstalledPackage(one.source, one.objects)).rejects.toMatchObject({
      code: 'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    });
  });

  it('installed 仍只产生数据对象，不在主进程暴露 executable loader', async () => {
    const one = await graphFixture();
    const staged = await stageInstalledPackage(one.source, one.objects);

    expect(Reflect.ownKeys(staged)).toEqual(['directory', 'packageRoot', 'digest', 'sealedObject']);
    expect(Reflect.ownKeys(staged.sealedObject)).toEqual([
      'objectDigest',
      'rootPackageDigest',
      'closureDigest',
      'resolutionReceiptDigest',
      'target',
    ]);
    expect(JSON.stringify(staged)).not.toContain(one.source);
  });
});
