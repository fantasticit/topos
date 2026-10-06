import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { migrate } from '@test-plugin/desktop-pet-migration';
import { createProcessContext, type DocStore } from '@topos/core';
import { parseToposPluginManifest, pluginKeyOf } from '@topos/plugin-contract';
import {
  DESKTOP_PET_PREFERENCES_KEY,
  readDesktopPetPreferences,
  writeDesktopPetPreferences,
} from '@topos/plugin-desktop-pet';
import {
  discoverInstalledPlugins,
  runPluginMigrations,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(
    homes.splice(0).map(async (home) => rm(home, { recursive: true, force: true })),
  );
});

async function catalog(loadMigration: PluginRuntimeCatalogEntry['loadMigration']) {
  const packageRoot = path.resolve(process.cwd(), '../topos-plugin-desktop-pet');
  const manifest = parseToposPluginManifest(
    await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
  );
  return {
    manifest,
    source: 'bundled',
    packageRoot,
    digest: 'sha256:desktop-pet-settings-owner-test',
    state: 'disabled',
    loadMigration,
  } satisfies PluginRuntimeCatalogEntry;
}

function failFirstReceipt(docs: DocStore, receiptKey: string): DocStore {
  let shouldFail = true;
  return {
    read: (key) => docs.read(key),
    exists: (key) => docs.exists(key),
    list: (prefix) => docs.list(prefix),
    delete: (key) => docs.delete(key),
    write(key, contents) {
      if (key === receiptKey && shouldFail) {
        shouldFail = false;
        return Promise.reject(new Error('RECEIPT_FAILED'));
      }
      return docs.write(key, contents);
    },
    ...(docs.stat === undefined ? {} : { stat: (key: string) => docs.stat!(key) }),
    ...(docs.runExclusive === undefined
      ? {}
      : {
          runExclusive: <T>(key: string, task: () => Promise<T>) => docs.runExclusive!(key, task),
        }),
  };
}

describe('桌面宠物 owner 设置命名空间', () => {
  it('真实偏好写入不在 installed plugin 根制造伪候选或拒绝诊断', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-pet-settings-owner-'));
    homes.push(home);
    const runtime = createProcessContext({ home });

    await writeDesktopPetPreferences(runtime.docs, {
      visible: true,
      independent: false,
      selectedPetId: 'mai-senpai',
      scale: 1,
    });
    const discovery = await discoverInstalledPlugins(path.join(home, 'plugins'));

    expect(discovery.rejected).toEqual([]);
    expect(discovery.candidates).toEqual([]);
    expect(DESKTOP_PET_PREFERENCES_KEY).toBe('plugin-settings/desktop-pet.json');
    runtime.dispose();
  });

  it('旧文档 cleanup 后 receipt 失败仍从 journal 恢复', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-pet-settings-migration-'));
    homes.push(home);
    const runtime = createProcessContext({ home });
    const legacy = {
      version: 1,
      visible: false,
      independent: true,
      selectedPetId: 'urban-witch',
      scale: 1.4,
    };
    await runtime.docs.write('plugins/desktop-pet/preferences.json', JSON.stringify(legacy));
    const receiptKey = `migrations/${pluginKeyOf('@topos/plugin-desktop-pet')}/receipt.json`;
    const docs = failFirstReceipt(runtime.docs, receiptKey);
    const loadMigration = vi.fn(async () => ({ migrate }));
    const entry = await catalog(loadMigration);

    expect((await runPluginMigrations(docs, [entry]))[0]).toMatchObject({ state: 'failed' });
    expect(await runtime.docs.read('plugins/desktop-pet/preferences.json')).toBeNull();
    expect(await runtime.docs.read(DESKTOP_PET_PREFERENCES_KEY)).not.toBeNull();
    expect(await runtime.docs.read(receiptKey)).toBeNull();
    await expect(runPluginMigrations(docs, [entry])).resolves.toEqual([
      { pluginId: '@topos/plugin-desktop-pet', state: 'complete' },
    ]);
    expect(loadMigration).toHaveBeenCalledTimes(1);
    expect(await readDesktopPetPreferences(runtime.docs)).toEqual(legacy);
    await expect(discoverInstalledPlugins(path.join(home, 'plugins'))).resolves.toMatchObject({
      candidates: [],
      rejected: [],
    });
    runtime.dispose();
  });
});
