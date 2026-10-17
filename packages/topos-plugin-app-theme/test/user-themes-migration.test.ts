/**
 * 用户主题：从上一代的 `<home>/desktop/themes` 搬进平台 dataDir 的整条链路。
 * 搬家规则本身（并存、失败重试、空目录……）在 `user-themes-legacy-migration.test.ts`；这里守的是
 * 「各个入口真的触发了它」、「新落点真的在平台 dataDir」以及「宿主自己的 desktop 配置不被碰」。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createAgentHomeLayout } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { appThemeControl } from '@/control.js';
import { readUserSkin, readUserSkins, removeUserSkin, writeUserSkin } from '@/store.js';
import { userThemesLocation } from '@/user-themes.js';
import { createSkinWatchPool } from '@/watch.js';

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-theme-migration-'));
  homes.push(home);
  return home;
}

const manifest = (id: string, name = id) =>
  JSON.stringify({
    schemaVersion: 1,
    id,
    name,
    origin: 'user',
    appearance: 'dark',
    hero: null,
    colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
  });

function plant(root: string, id: string, name?: string): void {
  fs.mkdirSync(path.join(root, id), { recursive: true });
  fs.writeFileSync(path.join(root, id, 'theme.json'), manifest(id, name));
}

describe('主题目录的落点', () => {
  it('新落点是平台布局给出的用户层 dataDir，旧落点是 desktop/themes', () => {
    const home = tempHome();
    const layout = createAgentHomeLayout(home);

    const location = userThemesLocation({ home }, 'u1');

    expect(location.dir).toBe(layout.user('u1').dataDir('themes'));
    expect(location.legacyDir).toBe(path.join(layout.root, 'desktop', 'themes'));
  });
});

describe('旧目录里的主题在首次访问时搬进来', () => {
  it('读取之前先搬家：旧主题照常可见，已住进新落点，宿主的 desktop 配置原样保留', () => {
    const home = tempHome();
    const location = userThemesLocation({ home }, 'local');
    plant(location.legacyDir, 'old-one', '旧的');
    const hostConfig = path.join(path.dirname(location.legacyDir), 'config.json');
    fs.writeFileSync(hostConfig, '{"name":"host"}');

    const listed = readUserSkins(location);

    expect(listed.map((one) => one.id)).toEqual(['old-one']);
    expect(fs.existsSync(path.join(location.dir, 'old-one', 'theme.json'))).toBe(true);
    expect(fs.existsSync(location.legacyDir)).toBe(false);
    expect(fs.readFileSync(hostConfig, 'utf8')).toBe('{"name":"host"}');
  });

  it('写入、删除、单读、控制面列出、目录监听这几个入口也都先搬家', () => {
    const home = tempHome();
    const location = userThemesLocation({ home }, 'local');
    for (const id of ['a-theme', 'b-theme', 'c-theme']) {
      plant(location.legacyDir, id);
    }

    expect(readUserSkin(location, 'a-theme')?.id).toBe('a-theme');
    removeUserSkin(location, 'b-theme');
    expect(fs.existsSync(path.join(location.dir, 'b-theme'))).toBe(false);
    writeUserSkin(location, { ...JSON.parse(manifest('d-theme')), hero: null });

    const rest = readUserSkins(location).map((one) => one.id);
    expect(rest).toEqual(['a-theme', 'c-theme', 'd-theme']);
  });

  it('控制面的列出与目录监听的开流都会触发搬家', async () => {
    const home = tempHome();
    const location = userThemesLocation({ home }, 'local');
    plant(location.legacyDir, 'via-control');

    const listed = (await appThemeControl.handle({ home }, 'theme.skin.list', {})) as {
      id: string;
    }[];
    expect(listed.map((one) => one.id)).toEqual(['via-control']);

    const watchHome = tempHome();
    const watchLocation = userThemesLocation({ home: watchHome }, 'local');
    plant(watchLocation.legacyDir, 'via-watch');
    const pool = createSkinWatchPool({ themes: () => watchLocation, onChange: () => undefined });
    const release = pool.retain();
    try {
      expect(fs.existsSync(path.join(watchLocation.dir, 'via-watch', 'theme.json'))).toBe(true);
    } finally {
      release();
      pool.close();
    }
  });

  it('新旧并存时以新为准：同名主题不被旧的覆盖', () => {
    const home = tempHome();
    const location = userThemesLocation({ home }, 'local');
    plant(location.legacyDir, 'same', '旧名字');
    plant(location.dir, 'same', '新名字');

    expect(readUserSkin(location, 'same')?.name).toBe('新名字');
    expect(fs.existsSync(path.join(location.legacyDir, 'same', 'theme.json'))).toBe(true);
  });

  it('不同用户各有各的主题目录', () => {
    const home = tempHome();
    plant(userThemesLocation({ home }, 'u1').legacyDir, 'mine');

    expect(readUserSkins(userThemesLocation({ home }, 'u1')).map((one) => one.id)).toEqual([
      'mine',
    ]);
    expect(readUserSkins(userThemesLocation({ home }, 'u2'))).toEqual([]);
  });
});
