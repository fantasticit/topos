import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { desktopPetControl } from '@/control.js';

function memoryDocs(): DocStore {
  const values = new Map<string, string>();
  return {
    read: async (key) => values.get(key as string) ?? null,
    write: async (key, contents) => void values.set(key as string, contents),
    exists: async (key) => values.has(key as string),
    delete: async (key) => values.delete(key as string),
    list: async () => [...values.keys()] as DocKey[],
  };
}

function contextOf(docs: DocStore): PluginControlContext {
  return {
    home: '/tmp/topos-pet-control-test',
    runtime: { docs } as NonNullable<PluginControlContext['runtime']>,
  };
}

describe('桌面宠物插件控制面', () => {
  it('目录 control 直接使用插件平台提供的用户目录且不要求配置存储', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-pet-control-'));
    try {
      await expect(
        desktopPetControl.handle({ home }, 'desktop-pet.pets.list', {}),
      ).resolves.toEqual([]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it('在插件自己的文档命名空间读写界面偏好', async () => {
    const docs = memoryDocs();
    const context = contextOf(docs);

    await expect(
      desktopPetControl.handle(context, 'desktop-pet.preferences.read', {}),
    ).resolves.toEqual({
      version: 1,
      visible: true,
      independent: false,
      selectedPetId: 'mai-senpai',
      scale: 1,
    });

    await expect(
      desktopPetControl.handle(context, 'desktop-pet.preferences.write', {
        visible: false,
        independent: true,
        selectedPetId: 'urban-witch',
        scale: 1.4,
      }),
    ).resolves.toMatchObject({ visible: false, independent: true, scale: 1.4 });
    expect(await docs.read('plugin-settings/desktop-pet.json' as DocKey)).toContain('urban-witch');
    await expect(
      desktopPetControl.handle(context, 'desktop-pet.preferences.read', {}),
    ).resolves.toMatchObject({
      visible: false,
      independent: true,
      selectedPetId: 'urban-witch',
      scale: 1.4,
    });
  });

  it('拒绝越界缩放值，不污染已经保存的配置', async () => {
    const docs = memoryDocs();
    const context = contextOf(docs);

    await expect(
      desktopPetControl.handle(context, 'desktop-pet.preferences.write', {
        visible: true,
        independent: false,
        selectedPetId: 'mai-senpai',
        scale: 9,
      }),
    ).rejects.toThrow();
    await expect(
      desktopPetControl.handle(context, 'desktop-pet.preferences.read', {}),
    ).resolves.toMatchObject({
      scale: 1,
    });
  });
});
