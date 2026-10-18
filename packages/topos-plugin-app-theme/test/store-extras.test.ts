/**
 * 盘上的主题目录：`<home>/desktop/themes/<id>/`，装 `theme.json` 加一张 `hero.*`。
 *
 * 这份用例守的是**盘上形态**本身——目录名即身份、四组新字段原样往返、壁纸有上限。
 * 「模型说得对不对」不在这一层（那是 `check.ts`），这里只答「写下去的和读回来的
 * 是不是同一份」。
 *
 * 词汇表上的一条如实说明：函数名仍叫 `...UserSkin`。线上那几条 RPC 是
 * `desktop.skin.*`、界面那边整套状态也叫 `skin`，把这一层单独改名只会得到
 * 「同一件事两个词」——那比名字不够漂亮贵得多。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  MAX_HERO_BYTES,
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

const homes: string[] = [];

function newHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-theme-'));
  homes.push(home);
  return home;
}

afterEach(() => {
  while (homes.length > 0) {
    fs.rmSync(homes.pop() as string, { recursive: true, force: true });
  }
});

const BASE: StoredSkin = {
  schemaVersion: 1,
  id: 'ocean-night',
  name: '深海',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#24C9D7', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' },
};

/** 一张真的 PNG（1x1，透明）。壁纸那几条要真字节，不能拿一段文本冒充。 */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('四组新字段的往返', () => {
  it('写下去的排版与色调，读回来一字不差——这是「主题能调字体」这句话的落点', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), {
      ...BASE,
      fonts: { sans: 'Inter, system-ui, sans-serif', mono: 'IBM Plex Mono, monospace' },
      typeScale: 1.15,
      radius: { card: 4, chip: 2 },
      tones: { blue: '#3355FF', danger: '#FF3355' },
    });

    const back = readUserSkin(themesAt(home), BASE.id);

    expect(back?.fonts).toEqual({
      sans: 'Inter, system-ui, sans-serif',
      mono: 'IBM Plex Mono, monospace',
    });
    expect(back?.typeScale).toBe(1.15);
    expect(back?.radius).toEqual({ card: 4, chip: 2 });
    expect(back?.tones).toEqual({ blue: '#3355FF', danger: '#FF3355' });
  });

  it('一条都不给的主题读回来就是没有这几个键——界面据此分辨「主题给了」与「主题没给」', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), BASE);

    const back = readUserSkin(themesAt(home), BASE.id);

    expect(Object.keys(back ?? {}).sort()).toEqual([
      'appearance',
      'colors',
      'hero',
      'id',
      'name',
      'origin',
      'schemaVersion',
    ]);
  });

  it('盘上那份手改坏了排版就整份读不出来，而不是带着一条能拼出第二条 CSS 声明的字体栈进界面', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), BASE);
    const file = path.join(themesRoot(themesAt(home)), BASE.id, 'theme.json');
    const body = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(file, JSON.stringify({ ...body, fonts: { mono: 'Menlo; color: red' } }));

    const reasons: string[] = [];
    const back = readUserSkin(themesAt(home), BASE.id, (_id, reason) => reasons.push(reason));

    expect(back).toBeUndefined();
    expect(reasons.join()).toContain('fonts.mono');
  });

  /**
   * **盘上那份的色调必须是六位十六进制**，而不是作者当初写的那一种。
   *
   * 这一条守的不是整洁，是界面活不活得下来：`theme.json` 里的色调值一路原样喂进
   * `@topos/app` 的 `hexToChannel`，那一层只认六位、认不出直接抛，而调用链
   * （`use-workspace-appearance.ts` 的 effect）上没有 try/catch——一个
   * `rgb(255, 0, 0)` 落到盘上，等于一套存得下、应用时整棵渲染树炸掉的主题。
   */
  it('色调落盘一律归一成六位十六进制——盘上不该出现 rgb() 或八位', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), {
      ...BASE,
      tones: { danger: 'rgb(255, 0, 0)', blue: '#0000ffff', rose: '#ff3355' },
    });

    const body = JSON.parse(
      fs.readFileSync(path.join(themesRoot(themesAt(home)), BASE.id, 'theme.json'), 'utf8'),
    ) as Record<string, unknown>;

    expect(body.tones).toEqual({ blue: '#0000FF', rose: '#FF3355', danger: '#FF0000' });
  });

  it('schemaVersion 不动：四组全是可选加法，旧清单照样读得出来', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), { ...BASE, typeScale: 1.2 });
    const body = JSON.parse(
      fs.readFileSync(path.join(themesRoot(themesAt(home)), BASE.id, 'theme.json'), 'utf8'),
    ) as Record<string, unknown>;

    expect(body.schemaVersion).toBe(1);
  });
});

describe('色板上的可选通道', () => {
  it('第二强调色写下去读回来一字不差', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), { ...BASE, colors: { ...BASE.colors, accentAlt: '#FF4D4F' } });

    expect(readUserSkin(themesAt(home), BASE.id)?.colors.accentAlt).toBe('#FF4D4F');
  });

  it('不给就不出现这个键——界面据此分辨「主题给了」与「主题没给」', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), BASE);

    expect(Object.keys(readUserSkin(themesAt(home), BASE.id)?.colors ?? {}).sort()).toEqual([
      'accent',
      'secondary',
      'surface',
      'text',
    ]);
  });

  it('盘上那份手改坏了第二强调色就整份读不出来，理由带着通道名', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), BASE);
    const file = path.join(themesRoot(themesAt(home)), BASE.id, 'theme.json');
    const body = JSON.parse(fs.readFileSync(file, 'utf8')) as { colors: Record<string, string> };
    fs.writeFileSync(
      file,
      JSON.stringify({ ...body, colors: { ...body.colors, accentAlt: 'red' } }),
    );

    const reasons: string[] = [];

    expect(
      readUserSkin(themesAt(home), BASE.id, (_id, reason) => reasons.push(reason)),
    ).toBeUndefined();
    expect(reasons.join()).toContain('colors.accentAlt');
  });
});

describe('壁纸', () => {
  it('data URL 落成一个真的文件，读回来还是 data URL', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), {
      ...BASE,
      hero: `data:image/png;base64,${PNG_BYTES.toString('base64')}`,
    });

    expect(fs.existsSync(path.join(themesRoot(themesAt(home)), BASE.id, 'hero.png'))).toBe(true);
    expect(readUserSkin(themesAt(home), BASE.id)?.hero).toBe(
      `data:image/png;base64,${PNG_BYTES.toString('base64')}`,
    );
  });

  it(`超过 ${String(MAX_HERO_BYTES)} 字节的壁纸写不下去——它要经 WebSocket 整份送进 webview`, () => {
    const home = newHome();
    const huge = Buffer.alloc(MAX_HERO_BYTES + 1).toString('base64');

    expect(() =>
      writeUserSkin(themesAt(home), { ...BASE, hero: `data:image/png;base64,${huge}` }),
    ).toThrow(/hero/);
    // **一个字节都不许留下**：半份主题比没有主题坏——它会出现在选择器里。
    expect(fs.existsSync(path.join(themesRoot(themesAt(home)), BASE.id))).toBe(false);
  });
});

describe('列举', () => {
  it('目录名就是身份：清单里写着别的 id 也按目录名算，否则删不掉的那一份每次都回来', () => {
    const home = newHome();
    writeUserSkin(themesAt(home), BASE);
    const file = path.join(themesRoot(themesAt(home)), BASE.id, 'theme.json');
    const body = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(file, JSON.stringify({ ...body, id: 'someone-else' }));

    expect(readUserSkins(themesAt(home)).map((one) => one.id)).toEqual([BASE.id]);

    removeUserSkin(themesAt(home), BASE.id);

    expect(readUserSkins(themesAt(home))).toEqual([]);
  });
});
