/**
 * **用户皮肤是一份用户可写的清单，而它会调度宿主去读文件。**
 *
 * `theme.json` 落在 `<home>/.topos-desktop/themes/<id>/`，里面的 `hero` 是一条
 * **相对路径**，`readHero` 会拿它去 `readFileSync`。也就是说：这个模块的输入
 * 有一半不是我们写的，另一半会变成一次真实的文件读取。清单里写
 * `../../../.ssh/id_rsa` 会发生什么，是这里唯一真正要紧的问题。
 *
 * 判据落在**盘上**（文件在不在、内容是什么），不落在返回值的形状——后者在
 * "什么都没写成"的时候也可能长得很像对的。
 */
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  readUserSkin,
  readUserSkins,
  removeUserSkin,
  themesRoot,
  writeUserSkin,
  type StoredSkin,
} from '@/store.js';
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-skins-'));
  dirs.push(made);
  return made;
}

/** 一张最小的合法皮肤。`hero` 由各用例自己给。 */
function skin(partial: Partial<StoredSkin> = {}): StoredSkin {
  return {
    schemaVersion: 1,
    id: 'midnight-blue',
    name: '午夜蓝',
    origin: 'user',
    appearance: 'dark',
    hero: null,
    colors: { accent: '#1A2B3C', secondary: '#4D5E6F', surface: '#000000', text: '#FFFFFF' },
    ...partial,
  };
}

/** 一个 1×1 的 PNG data URL，够走完"落成文件再读回来"这一路。 */
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('皮肤写进去读回来', () => {
  it('落在 themes/<id>/theme.json，读回来是同一张', async () => {
    const home = await tempHome();

    writeUserSkin(themesAt(home), skin());

    // 判据落在盘上：路径本身是与桌面端的约定，读函数自己说了不算。
    const file = path.join(themesRoot(themesAt(home)), 'midnight-blue', 'theme.json');
    expect(fs.existsSync(file)).toBe(true);
    expect(readUserSkin(themesAt(home), 'midnight-blue')?.name).toBe('午夜蓝');
  });

  it('颜色一律存成大写十六进制——同一个色写两种大小写不该变成两张皮肤', async () => {
    const home = await tempHome();

    writeUserSkin(themesAt(home), skin({ colors: { ...skin().colors, accent: '#1a2b3c' } }));

    expect(readUserSkin(themesAt(home), 'midnight-blue')?.colors.accent).toBe('#1A2B3C');
  });

  it('hero 的 data URL 落成同目录下的文件，读回来还是 data URL', async () => {
    const home = await tempHome();

    writeUserSkin(themesAt(home), skin({ hero: PNG_DATA_URL }));

    // 清单里存的是**文件名**，不是把整张图塞进 JSON。
    const raw = JSON.parse(
      fs.readFileSync(path.join(themesRoot(themesAt(home)), 'midnight-blue', 'theme.json'), 'utf8'),
    ) as { hero: string };
    expect(raw.hero).toBe('hero.png');
    expect(fs.existsSync(path.join(themesRoot(themesAt(home)), 'midnight-blue', 'hero.png'))).toBe(
      true,
    );
    expect(readUserSkin(themesAt(home), 'midnight-blue')?.hero).toBe(PNG_DATA_URL);
  });

  it('jpeg 与 webp 各按自己的后缀落盘，不是一律叫 .png', async () => {
    const home = await tempHome();

    writeUserSkin(themesAt(home), skin({ id: 'a-one', hero: 'data:image/jpeg;base64,//8=' }));
    writeUserSkin(themesAt(home), skin({ id: 'a-two', hero: 'data:image/webp;base64,//8=' }));

    expect(fs.existsSync(path.join(themesRoot(themesAt(home)), 'a-one', 'hero.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(themesRoot(themesAt(home)), 'a-two', 'hero.webp'))).toBe(true);
    // 读回来的 MIME 由后缀决定：存成 .jpg 却报 image/png，界面拿它当 PNG 解。
    expect(readUserSkin(themesAt(home), 'a-one')?.hero?.startsWith('data:image/jpeg;')).toBe(true);
    expect(readUserSkin(themesAt(home), 'a-two')?.hero?.startsWith('data:image/webp;')).toBe(true);
  });

  it('文件只对属主可读写', async () => {
    const home = await tempHome();

    writeUserSkin(themesAt(home), skin({ hero: PNG_DATA_URL }));

    const dir = path.join(themesRoot(themesAt(home)), 'midnight-blue');
    expect(fs.statSync(path.join(dir, 'theme.json')).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dir, 'hero.png')).mode & 0o777).toBe(0o600);
  });
});

describe('清单是用户可写的，因此当敌意输入处理', () => {
  it('hero 指向目录外的文件时读出来是空，不是那份文件的内容', async () => {
    const home = await tempHome();
    writeUserSkin(themesAt(home), skin());
    const dir = path.join(themesRoot(themesAt(home)), 'midnight-blue');
    const secret = path.join(home, 'secret.txt');
    fs.writeFileSync(secret, '这是不该被读到的东西');
    // 手改清单：正是"用户自己编辑 theme.json"这条真实路径。
    fs.writeFileSync(
      path.join(dir, 'theme.json'),
      JSON.stringify({ ...skin(), hero: '../../../secret.txt' }),
    );

    expect(readUserSkin(themesAt(home), 'midnight-blue')?.hero).toBeNull();
  });

  it('hero 写成绝对路径同样读不出来', async () => {
    const home = await tempHome();
    writeUserSkin(themesAt(home), skin());
    const secret = path.join(home, 'secret.txt');
    fs.writeFileSync(secret, '这是不该被读到的东西');
    fs.writeFileSync(
      path.join(themesRoot(themesAt(home)), 'midnight-blue', 'theme.json'),
      JSON.stringify({ ...skin(), hero: secret }),
    );

    expect(readUserSkin(themesAt(home), 'midnight-blue')?.hero).toBeNull();
  });

  it('删除只认合法 id——带 .. 的 id 一个字节都不许动', async () => {
    const home = await tempHome();
    writeUserSkin(themesAt(home), skin());

    removeUserSkin(themesAt(home), '../themes');
    removeUserSkin(themesAt(home), 'Midnight-Blue');

    // 上面两下若真落到 rmSync，themes 整棵就没了。
    expect(fs.existsSync(themesRoot(themesAt(home)))).toBe(true);
    expect(readUserSkin(themesAt(home), 'midnight-blue')).not.toBeUndefined();
  });

  it('删掉之后就读不出来了——上一条不是因为删除压根不工作', async () => {
    const home = await tempHome();
    writeUserSkin(themesAt(home), skin());

    removeUserSkin(themesAt(home), 'midnight-blue');

    expect(readUserSkin(themesAt(home), 'midnight-blue')).toBeUndefined();
  });

  it('大写 id 读不出来：目录名与 id 必须一一对应', async () => {
    const home = await tempHome();
    writeUserSkin(themesAt(home), skin());

    expect(readUserSkin(themesAt(home), 'Midnight-Blue')).toBeUndefined();
  });

  it('写入时就拒掉坏清单，不留一个读不出来的目录', async () => {
    const home = await tempHome();

    expect(() => {
      writeUserSkin(themesAt(home), skin({ colors: { ...skin().colors, accent: 'red' } }));
    }).toThrow();
    expect(() => {
      writeUserSkin(themesAt(home), skin({ name: '   ' }));
    }).toThrow();
    expect(() => {
      writeUserSkin(themesAt(home), skin({ appearance: 'sepia' as StoredSkin['appearance'] }));
    }).toThrow();
    expect(() => {
      writeUserSkin(themesAt(home), skin({ id: '../escape' }));
    }).toThrow();

    expect(fs.existsSync(themesRoot(themesAt(home)))).toBe(false);
  });
});

describe('目录名就是身份', () => {
  /**
   * **写与删按目录名，读却按 `theme.json` 里的 `id`**——这两者一分岔，同一个 id
   * 就会在清单里出现两次，而删除只删得掉与 id 同名的那个目录，另一份每次列举
   * 又回来。用户手动往 themes 底下拷一份主题正是让它分岔的那条路。
   */
  it('两个目录抄着同一个 id：列成两张，各按自己的目录名', async () => {
    const home = await tempHome();
    writeUserSkin(themesAt(home), skin({ id: 'aurora' }));
    const copied = path.join(themesRoot(themesAt(home)), 'midnight');
    fs.mkdirSync(copied, { recursive: true });
    fs.writeFileSync(path.join(copied, 'theme.json'), JSON.stringify(skin({ id: 'aurora' })));

    expect(readUserSkins(themesAt(home)).map((one) => one.id)).toEqual(['aurora', 'midnight']);
  });

  /**
   * 界面手里只有清单报的那个 id，删除也只能拿它去删。**清单报的 id 必须就是
   * 删得掉的那把键**，否则用户点了删除、卡片消失、下次列举它又回来。
   */
  it('清单报的 id 就是删得掉的键——判据落在盘上', async () => {
    const home = await tempHome();
    const copied = path.join(themesRoot(themesAt(home)), 'midnight');
    fs.mkdirSync(copied, { recursive: true });
    fs.writeFileSync(path.join(copied, 'theme.json'), JSON.stringify(skin({ id: 'aurora' })));

    for (const one of readUserSkins(themesAt(home))) {
      removeUserSkin(themesAt(home), one.id);
    }

    expect(fs.existsSync(copied)).toBe(false);
  });

  it('清单里压根没写 id 也读得出来：目录名已经说了它是谁', async () => {
    const home = await tempHome();
    const dir = path.join(themesRoot(themesAt(home)), 'hand-made');
    fs.mkdirSync(dir, { recursive: true });
    const withoutId: Record<string, unknown> = { ...skin() };
    delete withoutId.id;
    fs.writeFileSync(path.join(dir, 'theme.json'), JSON.stringify(withoutId));

    expect(readUserSkin(themesAt(home), 'hand-made')?.id).toBe('hand-made');
  });
});

describe('列举', () => {
  it('没有 themes 目录时是空表，不是抛错', async () => {
    const home = await tempHome();

    expect(readUserSkins(themesAt(home))).toEqual([]);
  });

  it('一张坏的不带垮整份列表', async () => {
    const home = await tempHome();
    writeUserSkin(themesAt(home), skin({ id: 'good-one' }));
    const broken = path.join(themesRoot(themesAt(home)), 'broken-one');
    fs.mkdirSync(broken, { recursive: true });
    fs.writeFileSync(path.join(broken, 'theme.json'), '{ 这不是 JSON');
    const empty = path.join(themesRoot(themesAt(home)), 'empty-one');
    fs.mkdirSync(empty, { recursive: true });

    expect(readUserSkins(themesAt(home)).map((one) => one.id)).toEqual(['good-one']);
  });
});

describe('壁纸构图落盘', () => {
  it('写进去读回来构图还在——它与壁纸分两项，图没变构图也改得动', async () => {
    const home = await tempHome();

    writeUserSkin(
      themesAt(home),
      skin({ heroComposition: { focusX: 0.14, focusY: 0.46, safeArea: 'left' } }),
    );

    expect(readUserSkin(themesAt(home), 'midnight-blue')?.heroComposition).toEqual({
      focusX: 0.14,
      focusY: 0.46,
      safeArea: 'left',
    });
  });

  it('手写一份越界构图的清单读不出来：这个目录是用户可写的，当敌意输入处理', async () => {
    const home = await tempHome();
    writeUserSkin(themesAt(home), skin());
    const file = path.join(themesRoot(themesAt(home)), 'midnight-blue', 'theme.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(
      file,
      JSON.stringify({ ...manifest, heroComposition: { focusX: 9 } }, null, 2),
      'utf8',
    );

    const rejections: string[] = [];
    const loaded = readUserSkin(themesAt(home), 'midnight-blue', (_id, reason) =>
      rejections.push(reason),
    );

    expect(loaded).toBeUndefined();
    expect(rejections.join('\n')).toContain('focusX');
  });
});
