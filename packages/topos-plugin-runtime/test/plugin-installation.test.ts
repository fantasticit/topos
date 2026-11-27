import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPluginInstallationService } from '@/plugin-installation.js';
import { startFilesystemPluginRuntimeHost } from '@/filesystem-host.js';
import { recoverPluginInstallations } from '@/plugin-install-recovery.js';
import {
  withPluginInstallationLock,
  readInstallationRecords,
  writeInstallationRecord,
} from '@/plugin-install-store.js';

let home: string;
let context: ReturnType<typeof createProcessContext>;
let root: string;
let source: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'topos-install-'));
  context = createProcessContext({ home });
  root = path.join(home, 'plugins');
  source = path.join(home, 'source');
  await mkdir(source);
  await writeFile(
    path.join(source, 'package.json'),
    JSON.stringify({
      name: '@fixture/new-extension',
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'plugin.mjs' },
        capability: {
          key: 'fixture-new-extension',
          title: '示例插件甲',
          description: '安装用例',
          defaultEnabled: false,
          dependencies: [],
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
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
  await writeFile(path.join(source, 'plugin.mjs'), 'throw new Error("检查不得执行");');
});
afterEach(async () => {
  context.dispose();
  await rm(home, { recursive: true, force: true });
});

function service() {
  return createPluginInstallationService({ root, docs: context.docs, reserved: () => [] });
}

describe('本地插件安装事务', () => {
  it('只提交确认过的副本，确认重放幂等，服务重启后回执仍可读', async () => {
    const manager = service();
    const preview = await manager.inspect('u1', source);
    await writeFile(path.join(source, 'plugin.mjs'), '源已变化');
    const receipt = await manager.confirm('u1', preview);
    expect(receipt.phase).toBe('committed');
    expect(await manager.confirm('u1', preview)).toEqual(receipt);
    expect((await service().list('u1')).map((one) => one.operationId)).toEqual([
      receipt.operationId,
    ]);
    const dirs = (await readdir(root)).filter((name) => !name.startsWith('.'));
    expect(dirs).toHaveLength(1);
    expect(await readFile(path.join(root, dirs[0]!, 'plugin.mjs'), 'utf8')).toBe(
      'throw new Error("检查不得执行");',
    );
  });

  it('拒绝篡改副本及跨用户确认，取消后不能安装', async () => {
    const manager = service();
    const preview = await manager.inspect('u1', source);
    await expect(manager.confirm('u2', preview)).rejects.toThrow();
    const staging = (await readdir(root)).find((name) => name.startsWith('.staging-'))!;
    await writeFile(path.join(root, staging, 'plugin.mjs'), '已被改动');
    await expect(manager.confirm('u1', preview)).rejects.toThrow();
    const next = await manager.inspect('u1', source);
    expect((await manager.cancel('u1', next.candidateId)).phase).toBe('cancelled');
    await expect(manager.confirm('u1', next)).rejects.toThrow();
    expect((await readdir(root)).filter((name) => !name.startsWith('.'))).toEqual([]);
  });

  it('发布后未提交的目录在恢复时撤回，committed 不因恢复重放被删除', async () => {
    const manager = service();
    const preview = await manager.inspect('u1', source);
    const receipt = await manager.confirm('u1', preview);
    const records = await readInstallationRecords(context.docs);
    const record = records[0]!;
    await writeInstallationRecord(context.docs, { ...record, phase: 'prepared' });
    await withPluginInstallationLock(context.docs, () =>
      recoverPluginInstallations(root, context.docs),
    );
    expect((await readdir(root)).filter((name) => !name.startsWith('.'))).toEqual([]);
    const restarted = service();
    const next = await restarted.inspect('u1', source);
    const committed = await restarted.confirm('u1', next);
    await withPluginInstallationLock(context.docs, () =>
      recoverPluginInstallations(root, context.docs),
    );
    expect(
      (await readInstallationRecords(context.docs)).find(
        (one) => one.operationId === committed.operationId,
      )?.phase,
    ).toBe('committed');
    expect(receipt.operationId).not.toBe(committed.operationId);
  });

  it('中止的检查不发布，未知版本账本不被覆盖', async () => {
    const aborted = new AbortController();
    aborted.abort();
    await expect(service().inspect('u1', source, aborted.signal)).rejects.toThrow();
    await context.docs.write('plugin-management/transactions/broken.json', '{"schemaVersion":999}');
    await expect(recoverPluginInstallations(root, context.docs)).rejects.toThrow();
    expect(await context.docs.read('plugin-management/transactions/broken.json')).toBe(
      '{"schemaVersion":999}',
    );
  });

  it('跨实例竞争最多一次发布，重复确认并发回同一事实', async () => {
    const first = service();
    const second = service();
    const a = await first.inspect('u1', source);
    const b = await second.inspect('u1', source);
    const results = await Promise.all([first.confirm('u1', a), first.confirm('u1', a)]);
    expect(results[0]).toEqual(results[1]);
    await expect(second.confirm('u1', b)).rejects.toThrow();
    expect((await readdir(root)).filter((name) => !name.startsWith('.'))).toHaveLength(1);
  });

  it('取消在重验期间到达时，不跨过发布临界点', async () => {
    let cancel: Promise<unknown> | undefined;
    let confirming = false;
    let candidateId = '';
    const manager = createPluginInstallationService({
      root,
      docs: context.docs,
      reserved: () => {
        if (confirming) {
          cancel = manager.cancel('u1', candidateId);
          confirming = false;
        }
        return [];
      },
    });
    const preview = await manager.inspect('u1', source);
    candidateId = preview.candidateId;
    confirming = true;
    await expect(manager.confirm('u1', preview)).rejects.toThrow();
    await cancel;
    expect((await readdir(root)).filter((name) => !name.startsWith('.'))).toEqual([]);
    expect((await manager.list('u1'))[0]?.phase).toBe('cancelled');
  });

  it('发现入口先恢复再读取，未确认候选不会进入目录', async () => {
    const manager = service();
    const preview = await manager.inspect('u1', source);
    await manager.confirm('u1', preview);
    const record = (await readInstallationRecords(context.docs))[0]!;
    await writeInstallationRecord(context.docs, { ...record, phase: 'prepared' });
    let recoveredBeforeDiscovery = false;
    const runtime = await startFilesystemPluginRuntimeHost({
      localRoot: root,
      installationDocs: context.docs,
      beforeDiscovery: async () => {
        recoveredBeforeDiscovery = (await readdir(root)).every((name) => name.startsWith('.'));
      },
    });
    try {
      expect(recoveredBeforeDiscovery).toBe(true);
      expect(runtime.catalog).toEqual([]);
    } finally {
      await runtime.revoke();
    }
  });

  it('恢复失败时暂停本地发现，不执行内容', async () => {
    await context.docs.write('plugin-management/transactions/broken.json', '{');
    const runtime = await startFilesystemPluginRuntimeHost({
      localRoot: root,
      installationDocs: context.docs,
    });
    try {
      expect(runtime.catalog).toEqual([]);
      expect(runtime.diagnostics.map((item) => item.code)).toEqual([
        'PLUGIN_INSTALL_RECOVERY_REQUIRED',
      ]);
    } finally {
      await runtime.revoke();
    }
  });

  it('提交标记写失败时，发布目录在发现前回退', async () => {
    const docs = {
      ...context.docs,
      write: async (key: string, value: string) => {
        const phase = (JSON.parse(value) as { phase?: string }).phase;
        if (phase === 'committed') {
          throw new Error('模拟提交前持久化失败');
        }
        await context.docs.write(key, value);
      },
    };
    const manager = createPluginInstallationService({ root, docs, reserved: () => [] });
    const preview = await manager.inspect('u1', source);
    await expect(manager.confirm('u1', preview)).rejects.toThrow();
    expect((await readdir(root)).filter((name) => !name.startsWith('.'))).toHaveLength(1);
    const runtime = await startFilesystemPluginRuntimeHost({
      localRoot: root,
      installationDocs: context.docs,
    });
    try {
      expect(runtime.catalog).toEqual([]);
      expect((await readInstallationRecords(context.docs))[0]?.phase).toBe('rolled-back');
    } finally {
      await runtime.revoke();
    }
  });

  it('提交已持久化但确认响应丢失时，重试读取 committed 而不二次发布', async () => {
    let failOnce = true;
    const docs = {
      ...context.docs,
      write: async (key: string, value: string) => {
        await context.docs.write(key, value);
        if (failOnce && (JSON.parse(value) as { phase?: string }).phase === 'committed') {
          failOnce = false;
          throw new Error('模拟持久化完成后响应丢失');
        }
      },
    };
    const manager = createPluginInstallationService({ root, docs, reserved: () => [] });
    const preview = await manager.inspect('u1', source);
    await expect(manager.confirm('u1', preview)).rejects.toThrow();
    expect((await manager.confirm('u1', preview)).phase).toBe('committed');
    expect((await readdir(root)).filter((name) => !name.startsWith('.'))).toHaveLength(1);
  });

  it('已发布目录被外部改变时，恢复不删除陌生内容', async () => {
    const manager = service();
    const preview = await manager.inspect('u1', source);
    await manager.confirm('u1', preview);
    const record = (await readInstallationRecords(context.docs))[0]!;
    await writeInstallationRecord(context.docs, { ...record, phase: 'prepared' });
    const target = (await readdir(root)).find((name) => !name.startsWith('.'))!;
    const file = path.join(root, target, 'plugin.mjs');
    await writeFile(file, '外部内容');
    await expect(recoverPluginInstallations(root, context.docs)).rejects.toThrow();
    expect(await readFile(file, 'utf8')).toBe('外部内容');
    expect((await readInstallationRecords(context.docs))[0]?.phase).toBe('recovery-required');
  });
});
