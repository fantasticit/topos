/**
 * **一份读不出来的主题，必须说出它为什么读不出来。**
 *
 * `.topos` 现在对模型是可写的（`runtime-access.ts`），于是多了一条谁都没设计过的路：
 * 模型绕开 `theme_save`，直接用 `Write` 往 `themes/<id>/theme.json` 里写一份。那份
 * 文件**不过校验**——`theme_save` 那侧的结构检查与对比度门槛一条都没跑。
 *
 * 此前的下场是 `readUserSkin` 的 `catch { return undefined }`：主题就是不出现，
 * 盘上有文件、界面上没有卡片、日志里没有一个字。而模型是靠 `theme_list` 观察的，
 * 它只会看到自己刚写的东西凭空消失，然后再写一遍——一模一样的一份。
 *
 * 所以判据落在 `theme_list` **交出去的那份返回值**上（那是模型真正读到的东西），
 * 不是某处内部状态：被拒的那份要带着 id 与**具体哪一项不对**一起出现。
 */
import { readUserSkins } from '@/store.js';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

const made: string[] = [];

function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-theme-'));
  made.push(home);
  return home;
}

/** 往主题目录里塞一份原始文本，绕开 `writeUserSkin` ——那正是模型用 `Write` 走的路。 */
function putRaw(home: string, id: string, body: string): void {
  const dir = path.join(themesAt(home).dir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'theme.json'), body);
}

const GOOD = JSON.stringify({
  schemaVersion: 1,
  id: 'user-00000001',
  name: '好的那份',
  appearance: 'light',
  colors: { accent: '#336699', secondary: '#446688', surface: '#ffffff', text: '#111111' },
  hero: null,
});

afterEach(() => {
  for (const home of made.splice(0)) {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

describe('读不出来的主题', () => {
  it('被拒的那份带着 id 与原因交出来，而不是无声消失', () => {
    const home = tempHome();
    putRaw(home, 'user-0000bad1', '{"schemaVersion":1,"id":"user-0000bad1"}');
    const rejected: { id: string; reason: string }[] = [];

    readUserSkins(themesAt(home), (id, reason) => {
      rejected.push({ id, reason });
    });

    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.id).toBe('user-0000bad1');
    // 原因要**点名是哪一项**。一句笼统的"非法"会让模型把每个字段挨个换一遍重试，
    // 那正是 `desktop-theme-check.ts` 当初逐项报错的同一条理由。
    expect(rejected[0]?.reason).toContain('name');
  });

  it('坏的那份不挡住好的那份——一份读不出来不等于整个目录作废', () => {
    const home = tempHome();
    putRaw(home, 'user-0000bad2', 'not json at all');
    putRaw(home, 'user-00000001', GOOD);

    const skins = readUserSkins(themesAt(home));

    expect(skins.map((skin) => skin.id)).toEqual(['user-00000001']);
  });

  /**
   * **不给回调也不能炸。** 既有调用点（`host.ts` 的 `listSkins`）一个参数都没传，
   * 而它服务的是界面的主题列表——那条路上多抛一个异常，用户看到的是整个设置页打不开。
   */
  it('不给回调时照旧只返回读得出来的那些', () => {
    const home = tempHome();
    putRaw(home, 'user-0000bad3', '{}');
    putRaw(home, 'user-00000001', GOOD);

    expect(readUserSkins(themesAt(home)).map((skin) => skin.id)).toEqual(['user-00000001']);
  });

  it('全都读得出来时一条都不报——不是每次列举都嚷嚷一遍', () => {
    const home = tempHome();
    putRaw(home, 'user-00000001', GOOD);
    const rejected: string[] = [];

    readUserSkins(themesAt(home), (id) => {
      rejected.push(id);
    });

    expect(rejected).toEqual([]);
  });
});
