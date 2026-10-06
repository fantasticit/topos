import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { startPluginRuntimeHost, type InstalledLifecyclePersistence } from '@/index.js';

const roots: string[] = [];

async function removeFixture(root: string): Promise<void> {
  async function makeWritable(entry: string): Promise<void> {
    try {
      await chmod(entry, 0o755);
      const children = await readdir(entry, { withFileTypes: true });
      await Promise.all(
        children.map((child) =>
          child.isDirectory()
            ? makeWritable(path.join(entry, child.name))
            : chmod(path.join(entry, child.name), 0o644),
        ),
      );
    } catch {
      // 路径可能尚未创建或已由用例删除。
    }
  }
  await makeWritable(root);
  await rm(root, { recursive: true, force: true });
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(removeFixture));
});

function memoryPersistence(): InstalledLifecyclePersistence {
  let source: string | undefined;
  let pending = Promise.resolve();
  return {
    read: async () => source,
    write: async (next) => {
      source = next;
    },
    async runExclusive<T>(action: () => Promise<T>): Promise<T> {
      const previous = pending;
      let release: () => void = () => undefined;
      pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        return await action();
      } finally {
        release();
      }
    },
  };
}

async function fixture(): Promise<{
  readonly root: string;
  readonly installedRoot: string;
  readonly source: string;
  readonly objectsRoot: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-installed-lifecycle-'));
  roots.push(root);
  const installedRoot = path.join(root, 'installed');
  const source = path.join(installedRoot, 'fixture');
  await mkdir(path.join(source, 'dist'), { recursive: true });
  await writeFile(path.join(source, 'dist', 'plugin.js'), 'export function activate() {}\n');
  await writeFile(
    path.join(source, 'package.json'),
    JSON.stringify({
      name: '@fixture/lifecycle',
      version: '1.0.0',
      type: 'module',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'lifecycle',
          title: '生命周期夹具',
          description: '验证已封存对象的持久生命周期。',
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
  return { root, installedRoot, source, objectsRoot: `${installedRoot}.objects` };
}

describe('installed plugin lifecycle', () => {
  it('approve 只发布新 revision，旧 runtime snapshot 保持 approval-required', async () => {
    const one = await fixture();
    const runtime = await startPluginRuntimeHost({
      installedRoot: one.installedRoot,
      installedLifecycle: { persistence: memoryPersistence(), objectsRoot: one.objectsRoot },
    });
    const lifecycle = runtime.installedLifecycle;
    expect(lifecycle).toBeDefined();
    if (lifecycle === undefined) {
      throw new Error('installed lifecycle 未接线');
    }
    const before = runtime.snapshot();
    const beforeEntry = before.catalog[0];

    await lifecycle.approve({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 0,
      expectedDigest: beforeEntry?.digest ?? '',
    });

    const after = runtime.snapshot();
    expect(before).toMatchObject({ revision: 0 });
    expect(beforeEntry).toMatchObject({ state: 'approval-required' });
    expect(after.revision).toBeGreaterThan(before.revision);
    expect(after.catalog[0]).toMatchObject({ state: 'disabled' });
    expect(runtime.snapshot()).toBe(after);
    await runtime.revoke();
  });

  it('approve 不启用；后续 enable、revoke、remove 只使用 sealed reference', async () => {
    const one = await fixture();
    const persistence = memoryPersistence();
    const importModule = vi.fn(async () => ({ activate() {} }));
    const runtime = await startPluginRuntimeHost({
      installedRoot: one.installedRoot,
      installedImportModule: importModule,
      installedLifecycle: { persistence, objectsRoot: one.objectsRoot },
    });
    const lifecycle = runtime.installedLifecycle;
    expect(lifecycle).toBeDefined();
    if (lifecycle === undefined) {
      throw new Error('installed lifecycle 未接线');
    }
    const entry = runtime.catalog[0];
    expect(entry).toMatchObject({ state: 'approval-required' });

    const approved = await lifecycle.approve({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 0,
      expectedDigest: entry?.digest ?? '',
    });
    expect(approved).toMatchObject({ revision: 1 });
    expect(runtime.catalog[0]).toMatchObject({ state: 'disabled' });
    expect(importModule).not.toHaveBeenCalled();

    await rm(one.source, { recursive: true });
    const enabled = await lifecycle.enable({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 1,
    });
    expect(enabled).toMatchObject({ revision: 2 });
    expect(runtime.catalog[0]).toMatchObject({
      state: 'unavailable',
      code: 'PLUGIN_INSTALLED_EXECUTOR_UNAVAILABLE',
    });
    const revoked = await lifecycle.revoke({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 2,
    });
    expect(revoked).toMatchObject({ revision: 3 });
    expect(runtime.catalog[0]).toMatchObject({ state: 'approval-required' });
    const removed = await lifecycle.remove({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 3,
    });
    expect(removed).toMatchObject({ revision: 4 });
    expect(importModule).not.toHaveBeenCalled();
    await runtime.revoke();

    const restored = await startPluginRuntimeHost({
      installedRoot: one.installedRoot,
      installedImportModule: importModule,
      installedLifecycle: { persistence, objectsRoot: one.objectsRoot },
    });
    const restoredLifecycle = restored.installedLifecycle;
    expect(restoredLifecycle).toBeDefined();
    if (restoredLifecycle === undefined) {
      throw new Error('installed lifecycle 未恢复');
    }
    expect(restored.catalog).toEqual([]);
    expect(restoredLifecycle.snapshot()).toMatchObject({
      revision: 4,
      records: [
        {
          pluginId: '@fixture/lifecycle',
          approved: false,
          desiredEnabled: false,
          removed: true,
          recoveryHeld: true,
          objectState: 'verified',
        },
      ],
    });
    expect(importModule).not.toHaveBeenCalled();
    await restored.revoke();
  });

  it('revision/digest 乐观并发冲突 fail-closed，且不写入启用意图', async () => {
    const one = await fixture();
    const runtime = await startPluginRuntimeHost({
      installedRoot: one.installedRoot,
      installedLifecycle: { persistence: memoryPersistence(), objectsRoot: one.objectsRoot },
    });
    const lifecycle = runtime.installedLifecycle;
    expect(lifecycle).toBeDefined();
    if (lifecycle === undefined) {
      throw new Error('installed lifecycle 未接线');
    }

    await expect(
      lifecycle.approve({
        pluginId: '@fixture/lifecycle',
        expectedRevision: 1,
        expectedDigest: runtime.catalog[0]?.digest ?? '',
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_LIFECYCLE_REVISION_CONFLICT' });
    await expect(
      lifecycle.approve({
        pluginId: '@fixture/lifecycle',
        expectedRevision: 0,
        expectedDigest: `sha256:${'0'.repeat(64)}`,
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_LIFECYCLE_DIGEST_CHANGED' });
    expect(lifecycle.snapshot()).toMatchObject({ revision: 0, records: [] });
    await runtime.revoke();
  });

  it('同 id 的新 sealed object 不继承旧批准', async () => {
    const one = await fixture();
    const persistence = memoryPersistence();
    const original = await startPluginRuntimeHost({
      installedRoot: one.installedRoot,
      installedLifecycle: { persistence, objectsRoot: one.objectsRoot },
    });
    const lifecycle = original.installedLifecycle;
    expect(lifecycle).toBeDefined();
    if (lifecycle === undefined) {
      throw new Error('installed lifecycle 未接线');
    }
    const originalDigest = original.catalog[0]?.digest ?? '';
    await lifecycle.approve({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 0,
      expectedDigest: originalDigest,
    });
    await original.revoke();

    await writeFile(
      path.join(one.source, 'dist', 'plugin.js'),
      'export function activate() { return "changed"; }\n',
    );
    const changed = await startPluginRuntimeHost({
      installedRoot: one.installedRoot,
      installedLifecycle: { persistence, objectsRoot: one.objectsRoot },
    });
    expect(changed.catalog[0]?.digest).not.toBe(originalDigest);
    expect(changed.catalog[0]).toMatchObject({
      state: 'approval-required',
      code: 'PLUGIN_APPROVAL_REQUIRED',
    });
    expect(changed.installedLifecycle?.snapshot()).toMatchObject({
      revision: 1,
      records: [{ rootPackageDigest: originalDigest, approved: true }],
    });
    await changed.revoke();
  });

  it('恢复时 seal 或 receipt 被替换则记录 unavailable，不回读 source 修复', async () => {
    const one = await fixture();
    const persistence = memoryPersistence();
    const runtime = await startPluginRuntimeHost({
      installedRoot: one.installedRoot,
      installedLifecycle: { persistence, objectsRoot: one.objectsRoot },
    });
    const lifecycle = runtime.installedLifecycle;
    expect(lifecycle).toBeDefined();
    if (lifecycle === undefined) {
      throw new Error('installed lifecycle 未接线');
    }
    await lifecycle.approve({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 0,
      expectedDigest: runtime.catalog[0]?.digest ?? '',
    });
    const objectRoot = path.dirname(runtime.catalog[0]?.packageRoot ?? '');
    const receipt = path.join(objectRoot, 'RESOLUTION.json');
    await chmod(objectRoot, 0o755);
    await chmod(receipt, 0o644);
    await writeFile(receipt, `${await readFile(receipt, 'utf8')}\n`);
    await rm(one.source, { recursive: true });
    await expect(
      lifecycle.enable({
        pluginId: '@fixture/lifecycle',
        expectedRevision: 1,
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_LIFECYCLE_OBJECT_INVALID' });
    const revoked = await lifecycle.revoke({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 1,
    });
    expect(revoked).toMatchObject({
      revision: 2,
      records: [{ approved: false, objectState: 'invalid' }],
    });
    const removed = await lifecycle.remove({
      pluginId: '@fixture/lifecycle',
      expectedRevision: 2,
    });
    expect(removed).toMatchObject({
      revision: 3,
      records: [{ removed: true, objectState: 'invalid' }],
    });
    await runtime.revoke();

    const restored = await startPluginRuntimeHost({
      installedRoot: one.installedRoot,
      installedLifecycle: { persistence, objectsRoot: one.objectsRoot },
    });
    const restoredLifecycle = restored.installedLifecycle;
    expect(restoredLifecycle).toBeDefined();
    if (restoredLifecycle === undefined) {
      throw new Error('installed lifecycle 未恢复');
    }
    expect(restoredLifecycle.snapshot()).toMatchObject({
      records: [{ pluginId: '@fixture/lifecycle', objectState: 'invalid' }],
    });
    await expect(
      restoredLifecycle.enable({
        pluginId: '@fixture/lifecycle',
        expectedRevision: 3,
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_LIFECYCLE_OBJECT_INVALID' });
    await restored.revoke();
  });
});
