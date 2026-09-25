/**
 * **控制面上那些"桌面端自己的"方法，得真的接在宿主上。**
 *
 * 这一组的实现各自都有用例（`desktop-settings` / `desktop-skins` / `user-name` /
 * `workspace-upload` / `vision-seam`），但它们调的是 `ToposHost` 的方法。而客户端够不到
 * 那些方法——它只发得出 JSON-RPC。中间那张方法表（`control.ts` 的 `METHODS`）断一条，
 * 实现照样全绿，用户点下去没反应：这正是本仓库反复栽过的「有实现、有用例、零调用者」。
 *
 * 判据因此一律落在**派发之后能观察到的事实**上（配置文件里的值、盘上的文件、
 * 下一次查询的返回），不是「返回里有 result 字段」——后者连方法接错了都发现不了。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { skinDraftProblem, themesRoot } from '@topos/plugin-app-theme';
import { describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import { readDesktopConfig } from '@/desktop-config.js';
import { userPromptsDir } from '@/user-prompt.js';

import { openWorkspace, withHost } from './support.js';

let nextId = 0;

async function call(
  host: Parameters<typeof dispatchControl>[0],
  method: string,
  params?: Record<string, unknown>,
) {
  nextId += 1;
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: nextId,
    method,
    ...(params === undefined ? {} : { params }),
  });
}

const SKIN = {
  schemaVersion: 1,
  id: 'skin-1',
  name: '夜里那套',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#123456', secondary: '#223344', surface: '#101010', text: '#f0f0f0' },
};

describe('桌面状态经控制面写下去', () => {
  it('后台运行、桌宠独立运行与客户端通知经控制面保存，且不覆盖现有设置', async () => {
    await withHost(async (host, home) => {
      await call(host, 'desktop.remember-workspace', { workspaceId: 'w1' });
      await call(host, 'desktop.remember-background', { enabled: true });
      await call(host, 'desktop.remember-pet-independent', { enabled: true });
      await call(host, 'desktop.remember-client-notifications', { enabled: false });

      expect(readDesktopConfig(home)).toEqual(
        expect.objectContaining({
          workspaceId: 'w1',
          keepAwake: true,
          petIndependent: true,
          clientNotifications: false,
        }),
      );
    });
  });

  it('发送快捷键经控制面保存后能从桌面设置读回', async () => {
    await withHost(async (host, home) => {
      await call(host, 'desktop.remember-composer-shortcut', { shortcut: 'enter' });
      const loaded = await call(host, 'desktop.settings');

      expect(readDesktopConfig(home).composerSendShortcut).toBe('enter');
      expect('result' in loaded ? loaded.result : null).toEqual(
        expect.objectContaining({ composerSendShortcut: 'enter' }),
      );
    });
  });

  it('发送快捷键与记忆候选整理开关共用桌面配置且互不覆盖', async () => {
    await withHost(async (host, home) => {
      await call(host, 'desktop.remember-composer-shortcut', { shortcut: 'enter' });
      await call(host, 'desktop.remember-memory-proposals', { enabled: true });

      const config = readDesktopConfig(home);
      expect([config.composerSendShortcut, config.memoryProposals]).toEqual(['enter', true]);
      const loaded = await call(host, 'desktop.settings');
      expect('result' in loaded ? loaded.result : null).toEqual(
        expect.objectContaining({ composerSendShortcut: 'enter', memoryProposals: true }),
      );
    });
  });

  it('不支持的发送快捷键会被拒绝，且不覆盖已保存的选择', async () => {
    await withHost(async (host, home) => {
      await call(host, 'desktop.remember-composer-shortcut', { shortcut: 'enter' });

      const refused = await call(host, 'desktop.remember-composer-shortcut', {
        shortcut: '任意按键',
      });

      expect('error' in refused).toBe(true);
      expect(readDesktopConfig(home).composerSendShortcut).toBe('enter');
    });
  });

  it('记住工作区、外观、称呼——三样都落进同一份配置，且互不覆盖', async () => {
    await withHost(async (host, home) => {
      await openWorkspace(host);

      await call(host, 'desktop.remember-workspace', { workspaceId: 'w1' });
      await call(host, 'desktop.remember-appearance', {
        scheme: 'dark',
        typeSize: 15,
        font: 'Sans',
        skinId: 'skin-1',
        petVisible: false,
        petScale: 4,
      });
      await call(host, 'desktop.remember-name', { displayName: '老赵' });

      const config = readDesktopConfig(home);
      expect([config.workspaceId, config.displayName]).toEqual(['w1', '老赵']);
      expect(config.appearance).toEqual({
        scheme: 'dark',
        typeSize: 15,
        font: 'Sans',
        skinId: 'skin-1',
        petVisible: false,
        petScale: 4,
      });
    });
  });

  it('外观只认得出自己认识的那几项——`scheme` 是枚举不是自由文本', async () => {
    await withHost(async (host, home) => {
      await call(host, 'desktop.remember-appearance', { scheme: '随便什么', typeSize: '大号' });

      // 两项都非法：整份 patch 为空，配置里不该凭空出现一个 appearance。
      expect(readDesktopConfig(home).appearance).toBeUndefined();
    });
  });

  it('称呼经控制面写下去时，模型读得到的那一节也跟着有', async () => {
    await withHost(async (host, home) => {
      await call(host, 'desktop.remember-name', { displayName: '老赵' });

      const body = await readFile(path.join(userPromptsDir(home), '06-user.md'), 'utf8');
      expect(body).toContain('老赵');
    });
  });

  it('空串是一个答案，要走得通——「先跳过」与「把名字删掉」发的都是它', async () => {
    /*
     * 这条走的是**真宿主的控制面**，不是假宿主。前者会校验参数，后者不会——而正是
     * 这个差别让一个百分之百失败的功能在三层用例里全绿：`requiredString` 拒空串，
     * 于是引导页点「先跳过」拿到的是一条错误横幅加原地不动的引导页。
     */
    await withHost(async (host, home) => {
      await call(host, 'desktop.remember-name', { displayName: '老赵' });

      const cleared = await call(host, 'desktop.remember-name', { displayName: '' });

      expect('error' in cleared ? cleared.error : null).toBeNull();
      const config = readDesktopConfig(home);
      // 名字没了，"问过了"留下来；那一节提示词也跟着删——三样必须一起兑现。
      expect([config.displayName, config.nameSkipped]).toEqual([undefined, true]);
      await expect(
        readFile(path.join(userPromptsDir(home), '06-user.md'), 'utf8'),
      ).rejects.toThrow();
    });
  });

  it('称呼这一项仍然必须是字符串——放行空串不等于什么都收', async () => {
    await withHost(async (host) => {
      const refused = await call(host, 'desktop.remember-name', { displayName: 42 });

      expect('error' in refused).toBe(true);
    });
  });

  it('皮肤存得下、列得出、删得掉', async () => {
    await withHost(async (host) => {
      await call(host, 'desktop.skin.save', SKIN);
      const listed = await call(host, 'desktop.skin.list');
      await call(host, 'desktop.skin.remove', { id: 'skin-1' });
      const afterRemoval = await call(host, 'desktop.skin.list');

      expect(
        'result' in listed ? (listed.result as { id: string }[]).map((s) => s.id) : [],
      ).toEqual(['skin-1']);
      expect('result' in afterRemoval ? afterRemoval.result : null).toEqual([]);
    });
  });

  it('列出来的那份原样存回去要存得下——`hero: null` 是没有壁纸，不是非法参数', async () => {
    await withHost(async (host) => {
      await call(host, 'desktop.skin.save', SKIN);
      const listed = await call(host, 'desktop.skin.list');
      const roundTrip = ('result' in listed ? (listed.result as Record<string, unknown>[]) : [])[0];

      // 没有壁纸的皮肤读出来就是 `hero: null`：这条回环断了，用户看到的只是"存不下去"。
      expect(roundTrip?.hero).toBeNull();
      const again = await call(host, 'desktop.skin.save', roundTrip);
      expect('error' in again ? again.error : null).toBeNull();
    });
  });

  /*
   * **色板上的可选通道也要原样带过去，理由与上面那条排版四组逐字相同。**
   *
   * `storedSkinOf` 挑 `colors` 时只点名了必填那四个，于是界面最自然的那条路
   * ——「列出来、改两笔、再存回去」（`pushAppearance` 就是
   * `desktop.skin.save({ ...state.skin })`）——会把模型刚配好的第二强调色抹掉：
   * 用户只是在设置里动了一下字号，盘上却不留痕迹，界面上也没有一个字。
   *
   * 排版那四组早就被 `pickThemeExtras` 防住了，而色板这一侧的可选通道是后补的，
   * 它住在 `colors` 这个子对象里，没被那条防线盖到。**同一个陷阱的第二个入口。**
   */
  it('色板上的可选通道存得回去——动一下字号不该把第二强调色抹掉', async () => {
    await withHost(async (host) => {
      const withAlt = { ...SKIN, colors: { ...SKIN.colors, accentAlt: '#7A5CFF' } };
      await call(host, 'desktop.skin.save', withAlt);
      const listed = await call(host, 'desktop.skin.list');
      const roundTrip = ('result' in listed ? (listed.result as Record<string, unknown>[]) : [])[0];

      expect((roundTrip?.colors as Record<string, unknown>)?.accentAlt).toBe('#7A5CFF');

      // 再存一轮：这一条断了的现象是"存过一次还在，存第二次没了"。
      await call(host, 'desktop.skin.save', roundTrip);
      const again = await call(host, 'desktop.skin.list');
      const second = ('result' in again ? (again.result as Record<string, unknown>[]) : [])[0];
      expect((second?.colors as Record<string, unknown>)?.accentAlt).toBe('#7A5CFF');
    });
  });

  /*
   * **坏色调要被**拒绝**，不能被静默丢掉。** 这条守的是 `storedSkinOf` 那条路上一个
   * 真出现过的回归：`pickTones` 一度加了道「归一后不是六位就不收」的闸，想让它自己
   * 兑现「落盘一律六位」。那条路当时是**先挑后判**的——带透明度的色调在挑的时候就没了，
   * `writeUserSkin` 再校验时它已经不在输入里，于是那句点名的中文拒绝永远不出现：
   * 用户看到保存成功，盘上少一档色调，没有任何一处说得出为什么。
   *
   * 那道闸当时是**零覆盖**加上去、又零覆盖撤下来的，两次都没有一条用例红。这一条就是
   * 补上的那个守卫：把闸加回去，它必红。
   *
   * **那条路现在是先判再挑**（见下面那组），所以这一条今天是在守判定本身还在不在，
   * 而不再是在守「透明度这个值恰好挺过了挑」这份运气。
   *
   * **只断言 message 点到了是哪一档**，不钉整句文案——文案会改，「说得出是哪个通道」
   * 才是这里要守的东西。
   */
  it('带透明度的色调要被拒绝并点名，不能静默丢掉那一档', async () => {
    await withHost(async (host) => {
      const bad = { ...SKIN, tones: { blue: '#01020380', rose: '#AABBCC' } };
      const saved = await call(host, 'desktop.skin.save', bad);

      expect('error' in saved).toBe(true);
      const message = 'error' in saved ? (saved.error as { message: string }).message : '';
      expect(message).toContain('tones.blue');

      // 拒绝要彻底：盘上不该留下一份「少了一档色调」的主题。
      const listed = await call(host, 'desktop.skin.list');
      expect('result' in listed ? (listed.result as unknown[]).length : -1).toBe(0);
    });
  });

  /*
   * **同一份坏输入，模型那条路与这条 RPC 必须给同一个答案。**
   *
   * 上面那条只守住了色调一格，而它能绿是因为透明度那个值恰好挺过了「挑」这一步、
   * 撑到 `writeUserSkin` 才被判。**别的坏输入没有这个运气**：闭集外的色板通道、
   * 拼错一个字母的可选通道、构图里不认得的那一项——它们在挑的时候就没了，于是
   * `writeUserSkin` 拿到的是一份干净清单，保存成功，坏键静默消失。用户与模型
   * 看到的都是「存下了」，而盘上那份主题不是他写的那一份。
   *
   * 对比度那一档更彻底：那道闸此前**根本不在这条路上**，只有模型过得到它。
   *
   * 每行断两件事，各守各的：
   *
   *  - `toContain` 守「说得出是哪一项不对」，只认那个字段名，文案怎么改都不碰它；
   *  - `toBe` 守**两条路说的是同一句**——它钉的不是文案本身，而是宿主没有把插件那句
   *    包一层、改一个字或换成自己的说法。这一条是跨包的，也是这批改动的全部主张：
   *    判定收成一份之后，「交出去的还是不是同一句」得有东西红。
   *
   * **往这张表里加行时注意**：期望值取的是 `skinDraftProblem(row.params)`，不带盘上
   * 那一份的回调。这几行都跑在空 themes 目录下，两者必然一致；哪天加一行带 `seed` 的，
   * 期望值走的是没有豁免的分支、实际值走的是有豁免的分支，红得会很难看懂。
   */
  const REFUSED = [
    {
      what: '闭集外的色板通道',
      params: { ...SKIN, colors: { ...SKIN.colors, panelAlt: '#123456' } },
      named: 'panelAlt',
    },
    {
      what: '拼错一个字母的可选通道',
      params: { ...SKIN, colors: { ...SKIN.colors, accentalt: '#123456' } },
      named: 'accentalt',
    },
    {
      what: '构图里不认得的那一项',
      params: { ...SKIN, heroComposition: { focusZ: 0.5 } },
      named: 'focusZ',
    },
    {
      what: '色调表上不认得的那一档',
      params: { ...SKIN, tones: { bogus: '#AABBCC' } },
      named: 'bogus',
    },
    {
      what: '越界的遮罩浓度',
      params: { ...SKIN, heroComposition: { maskOpacity: 1.4 } },
      named: 'maskOpacity',
    },
    {
      what: '带透明度的遮罩颜色',
      params: { ...SKIN, heroComposition: { maskColor: '#33445580' } },
      named: 'maskColor',
    },
    {
      what: '看不清的正文',
      params: {
        ...SKIN,
        appearance: 'light',
        colors: { ...SKIN.colors, surface: '#FFFFFF', text: '#F8F8F8' },
      },
      named: '4.5',
    },
  ] as const;

  for (const row of REFUSED) {
    it(`${row.what}要被拒绝并点名，不能静默丢掉`, async () => {
      await withHost(async (host) => {
        const saved = await call(host, 'desktop.skin.save', row.params);

        expect('error' in saved).toBe(true);
        const message = 'error' in saved ? (saved.error as { message: string }).message : '';
        expect(message).toContain(row.named);
        /*
         * **逐字相等，不是「包含」。**
         *
         * 「两条路交出去的是同一句拒绝」这条主张此前没有一条用例守得住宿主这一侧：
         * 插件那边比的是 `checkThemeDraft` 与 `skinDraftProblem`，而前者的实现就是
         * 直接转发后者——那个比较近乎恒真。于是宿主在这一句上加个前缀、改个措辞、
         * 或者干脆换成自己写的一句笼统的话，两个包的用例全绿。
         *
         * 判据只能落在**跨包**的这一句上：模型那条路说什么，这条 RPC 就说什么。
         */
        expect(message).toBe(skinDraftProblem(row.params));

        // 拒绝要彻底：盘上不该留下一份「少了一项」的主题。
        const listed = await call(host, 'desktop.skin.list');
        expect('result' in listed ? (listed.result as unknown[]).length : -1).toBe(0);
      });
    });
  }

  /*
   * **壁纸是两条路唯一不共用的判定，而这条路收 data URL。**
   *
   * 模型那条路把 data URL 拒得很硬（几 MB base64 原样进会话日志）。这条路相反：
   * 用户上传的图由 webview 读成 base64，除此之外它**没有别的形态可送**（webview
   * 读不了磁盘上的图）。把那条规矩并进共用判定，界面上「上传一张壁纸」会百分之百
   * 失败——而在补这条之前，整个宿主包里没有一条用例会为此变红（实测：并进去之后
   * 只有插件那一侧红了一条）。
   */
  it('上传来的壁纸是一段 data URL，这条路必须收', async () => {
    await withHost(async (host) => {
      const png = 'data:image/png;base64,iVBORw0KGgo=';
      const saved = await call(host, 'desktop.skin.save', { ...SKIN, hero: png });

      expect('error' in saved ? (saved.error as { message: string }).message : null).toBeNull();
      const listed = await call(host, 'desktop.skin.list');
      const stored = ('result' in listed ? (listed.result as Record<string, unknown>[]) : [])[0];
      // 落盘的是那张图的字节，读回来仍是一段 data URL——壁纸真的存下了，不只是没报错。
      expect(String(stored?.hero ?? '')).toContain('base64,');
    });
  });

  /**
   * **壁纸叠加那三格要真的经这条 RPC 落到盘上。**
   *
   * 界面调的就是它（`pushAppearance` 的 `desktop.skin.save({ ...state.skin })`）。
   * `storedSkinOf` 这一侧一行都不认识这三格——它走的是插件那份 `pickThemeExtras`。
   * 正因为如此才要有这一条：哪天有人把那一句挑改回手工枚举，用户拖完滑块屏幕上变了、
   * 盘上一个字没记，而宿主这一侧不会有任何东西红。
   *
   * 顺带守住**归一**：客户端送 `rgb()` 或小写六位，盘上一律 `#RRGGBB`——界面那一层
   * 的 `hexToChannel` 只认这一种。
   */
  it('壁纸叠加那三格经这条 RPC 原样落盘，遮罩颜色归一成六位', async () => {
    await withHost(async (host) => {
      const saved = await call(host, 'desktop.skin.save', {
        ...SKIN,
        heroComposition: { maskColor: '#aabbcc', maskOpacity: 0.4, panelOpacity: 0.6 },
      });

      expect('error' in saved ? (saved.error as { message: string }).message : null).toBeNull();
      const listed = await call(host, 'desktop.skin.list');
      const stored = ('result' in listed ? (listed.result as Record<string, unknown>[]) : [])[0];

      expect(stored?.heroComposition).toEqual({
        maskColor: '#AABBCC',
        maskOpacity: 0.4,
        panelOpacity: 0.6,
      });
    });
  });

  /*
   * **明暗这一格从前是被悄悄改掉的，不是被拒的。** `storedSkinOf` 写的是
   * `params.appearance === 'dark' ? 'dark' : 'light'`——客户端发来一个拼错的
   * `'Dark'`，落盘的是一套亮色主题，而没有任何一处说得出为什么。
   */
  it('明暗填错时要被拒，而不是悄悄当成亮色存下去', async () => {
    await withHost(async (host) => {
      const saved = await call(host, 'desktop.skin.save', { ...SKIN, appearance: 'Dark' });

      expect('error' in saved).toBe(true);
      expect('error' in saved ? (saved.error as { message: string }).message : '').toContain(
        'appearance',
      );
    });
  });
});

/**
 * **门槛守的是「写进来一套新色板」，不是「这份主题此刻长什么样」。**
 *
 * 读盘那条路刻意没有对比度门槛（`readUserSkin` 与 `writeUserSkin` 共用的结构校验里
 * 没有它），为的是不让用户手里那些老主题从选择器里凭空消失。于是盘上完全可以躺着
 * 一份低对比度的主题——用户在文件管理器里拷一份第三方主题进去就是一条现成的路，
 * `adoptAppearance` 自己的注释也写着这条。
 *
 * 那份主题列得出来，却存不回去的话，坏掉的不止是「这套主题存不下」：界面推送外观
 * 是 `desktop.skin.save` 在前、`desktop.remember-appearance` 在后（`appearance-sync.ts`
 * 的 `pushAppearance`），前一条抛了后一条根本不发。用户此刻改的是字号、明暗或字体，
 * 那次改动一个字都不落盘，而报出来的错在讲对比度——**只要这套主题还选着，整个外观
 * 设置面板就是坏的**。
 */
describe('盘上已经躺着的那份主题，原样存回去要存得下', () => {
  const DIM = {
    schemaVersion: 1,
    id: 'dim-legacy',
    name: '手拷进来的那套',
    origin: 'user',
    appearance: 'light',
    hero: null,
    // 正文几乎与底色同色：这套色板过不了门槛，而它已经在盘上了。
    colors: { accent: '#123456', secondary: '#223344', surface: '#FFFFFF', text: '#F8F8F8' },
  };

  async function seedDim(home: string): Promise<void> {
    const dir = path.join(themesRoot(home), DIM.id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'theme.json'), `${JSON.stringify(DIM, null, 2)}\n`, 'utf8');
  }

  async function listSkins(host: Parameters<typeof dispatchControl>[0]) {
    const listed = await call(host, 'desktop.skin.list');
    return 'result' in listed ? (listed.result as Record<string, unknown>[]) : [];
  }

  it('列得出来的那一份原样发回去要放行', async () => {
    await withHost(
      async (host) => {
        const rows = await listSkins(host);
        // 先证明它真的列得出来：列不出来的话下面那句放行是在验一件不存在的事。
        expect(rows.map((one) => one.id)).toEqual(['dim-legacy']);

        const again = await call(host, 'desktop.skin.save', rows[0]);

        expect('error' in again ? (again.error as { message: string }).message : null).toBeNull();
      },
      { seed: seedDim },
    );
  });

  it('同一套主题被改坏一格颜色，照旧拦下', async () => {
    await withHost(
      async (host) => {
        const rows = await listSkins(host);
        const edited = {
          ...rows[0],
          colors: { ...(rows[0]?.colors as Record<string, unknown>), text: '#FAFAFA' },
        };

        const saved = await call(host, 'desktop.skin.save', edited);

        expect('error' in saved).toBe(true);
        expect('error' in saved ? (saved.error as { message: string }).message : '').toContain(
          '4.5',
        );
      },
      { seed: seedDim },
    );
  });

  it('放行只认那份主题自己，别的标识照旧拦下', async () => {
    await withHost(
      async (host) => {
        // 盘上那份低对比度主题不该给同样色板的**新**主题发通行证。
        const saved = await call(host, 'desktop.skin.save', {
          ...SKIN,
          appearance: 'light',
          colors: { ...SKIN.colors, surface: '#FFFFFF', text: '#F8F8F8' },
        });

        expect('error' in saved).toBe(true);
        expect('error' in saved ? (saved.error as { message: string }).message : '').toContain(
          '4.5',
        );
      },
      { seed: seedDim },
    );
  });
});

describe('工作区与上传经控制面', () => {
  it('工作区列表按清单创建时间倒序，重命名后顺序不变，同刻按 ID 稳定排列', async () => {
    await withHost(async (host) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-09-21T09:00:00.000Z'));
        await call(host, 'workspace.create', { workspaceId: 'a-old', name: '旧工作区' });
        vi.setSystemTime(new Date('2026-09-22T09:00:00.000Z'));
        await call(host, 'workspace.create', { workspaceId: 'z-new', name: '新工作区' });
        await call(host, 'workspace.create', { workspaceId: 'b-new', name: '同时创建' });

        const ids = async () => {
          const listed = await call(host, 'workspace.list');
          return 'result' in listed ? (listed.result as { id: string }[]).map((row) => row.id) : [];
        };
        expect(await ids()).toEqual(['b-new', 'z-new', 'a-old']);

        await call(host, 'workspace.rename', { workspaceId: 'a-old', name: '改名后仍最旧' });
        expect(await ids()).toEqual(['b-new', 'z-new', 'a-old']);

        await call(host, 'workspace.remove', { workspaceId: 'a-old' });
        expect(await ids()).toEqual(['b-new', 'z-new']);
        vi.setSystemTime(new Date('2026-09-23T09:00:00.000Z'));
        await call(host, 'workspace.create', { workspaceId: 'a-old', name: '恢复显示' });
        expect(await ids()).toEqual(['b-new', 'z-new', 'a-old']);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('建工作区时带不带名字是两条路，列表里都看得见', async () => {
    await withHost(async (host) => {
      await call(host, 'workspace.create', { workspaceId: 'w-named', name: '起了名字的' });
      await call(host, 'workspace.create', { workspaceId: 'w-bare' });
      const listed = await call(host, 'workspace.list');

      const rows = 'result' in listed ? (listed.result as { id: string; name: string }[]) : [];
      // 先证明两条都在：`find` 落空时 `?.name` 是 undefined，下面那句照样通过——
      // 而"根本没列出来"恰恰是这条用例要防的失败形态。
      expect(rows.map((one) => one.id)).toEqual(expect.arrayContaining(['w-named', 'w-bare']));
      expect(rows.find((one) => one.id === 'w-named')?.name).toBe('起了名字的');
      // 不给名字时不许列成空白——那一行在侧栏上点不出任何意义。
      expect(rows.find((one) => one.id === 'w-bare')?.name).not.toBe('');
    });
  });

  it('重命名只改列表显示名，不改工作区目录或清单名', async () => {
    await withHost(async (host) => {
      await call(host, 'workspace.create', { workspaceId: 'w-rename', name: '原名称' });
      const before = await host.workspaceOf('w-rename');

      await call(host, 'workspace.rename', { workspaceId: 'w-rename', name: '新名称' });
      const listed = await call(host, 'workspace.list');
      const rows = 'result' in listed ? (listed.result as { id: string; name: string }[]) : [];
      const after = await host.workspaceOf('w-rename');

      expect(rows.find((one) => one.id === 'w-rename')?.name).toBe('新名称');
      expect(after.scope.root).toBe(before.scope.root);
      expect(after.manifest.name).toBe('原名称');
    });
  });

  it('从列表移除后目录和文件仍保留，重新创建同一登记可恢复显示', async () => {
    await withHost(async (host) => {
      await call(host, 'workspace.create', { workspaceId: 'w-hide', name: '保留内容' });
      const workspace = await host.workspaceOf('w-hide');
      const marker = path.join(workspace.scope.root, '保留.txt');
      await writeFile(marker, '仍在', 'utf8');

      await call(host, 'workspace.remove', { workspaceId: 'w-hide' });
      const hidden = await call(host, 'workspace.list');

      expect(
        'result' in hidden
          ? (hidden.result as { id: string }[]).some((one) => one.id === 'w-hide')
          : true,
      ).toBe(false);
      expect(await readFile(marker, 'utf8')).toBe('仍在');

      await call(host, 'workspace.create', { workspaceId: 'w-hide', name: '再次显示' });
      const restored = await call(host, 'workspace.list');
      expect(
        'result' in restored
          ? (restored.result as { id: string; name: string }[]).find((one) => one.id === 'w-hide')
              ?.name
          : undefined,
      ).toBe('再次显示');
    });
  });

  it('一次列出全部可见工作区的任务，并排除已移除工作区', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('w-a', 'A');
      await host.createSession('s-a', 'w-a');
      await host.createWorkspace('w-b', 'B');
      await host.createSession('s-b', 'w-b');
      await call(host, 'workspace.remove', { workspaceId: 'w-b' });

      const listed = await call(host, 'session.list-all');
      const rows =
        'result' in listed ? (listed.result as { sessionId: string; workspaceId: string }[]) : [];

      expect(rows.map((one) => [one.sessionId, one.workspaceId])).toEqual([['s-a', 'w-a']]);
    });
  });

  it('上传落进选中工作区的 uploads/，客户端拿到的是相对路径', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const saved = await call(host, 'workspace.upload', {
        name: '图.png',
        bytes: Buffer.from('假装是图').toString('base64'),
      });

      const result = 'result' in saved ? (saved.result as { path: string; bytes: number }) : null;
      expect(result?.path).toBe('uploads/图.png');
      const root = (await host.workspaceOf('w1')).scope.root;
      expect(await readFile(path.join(root, 'uploads', '图.png'), 'utf8')).toBe('假装是图');
    });
  });

  it('名字剥完为空的上传当场拒绝，而不是落成一个没人认得的文件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const refused = await call(host, 'workspace.upload', {
        name: '../',
        bytes: Buffer.from('x').toString('base64'),
      });

      expect('error' in refused).toBe(true);
    });
  });

  /**
   * 走本机路径那条**也得真的挂在方法表上**。少这一行的话，`copyUploadFor` 有实现、
   * 有用例、零调用者，而桌面端点下附件按钮只会拿到一句「未知方法」。
   */
  it('给一条本机路径就复制进 uploads/，回的同样是相对路径', async () => {
    await withHost(async (host, home) => {
      await openWorkspace(host);
      const source = path.join(home, '报告.pdf');
      await writeFile(source, '假装是 PDF', 'utf8');

      const saved = await call(host, 'workspace.upload-path', { source });

      const result = 'result' in saved ? (saved.result as { path: string; bytes: number }) : null;
      expect(result?.path).toBe('uploads/报告.pdf');
      const root = (await host.workspaceOf('w1')).scope.root;
      expect(await readFile(path.join(root, 'uploads', '报告.pdf'), 'utf8')).toBe('假装是 PDF');
    });
  });

  it('路径指不到东西时报错，而不是落成一个空文件', async () => {
    await withHost(async (host, home) => {
      await openWorkspace(host);

      const refused = await call(host, 'workspace.upload-path', {
        source: path.join(home, '没有这份.pdf'),
      });

      expect('error' in refused).toBe(true);
    });
  });
});

describe('模型档案经控制面', () => {
  it('存下的档案带着可选字段一起回来——上下文窗口与计费口径都不许在路上掉', async () => {
    await withHost(async (host) => {
      const saved = await call(host, 'model.channel.upsert', {
        displayName: '本机',
        protocol: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:9',
        auth: 'none',
      });
      const channelId = (saved as { result: { id: string } }).result.id;
      await call(host, 'model.profile.create-many', {
        profiles: [
          {
            channelId,
            displayName: '本机配置',
            remoteModelId: 'demo',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: {},
            fillUsage: ['cacheWriteTokens', 42],
            contextWindow: 200_000,
            usageScope: 'cache-included',
          },
        ],
        defaultProfileIndex: 0,
      });

      const listed = await call(host, 'model.list');
      const profiles =
        'result' in listed ? (listed.result as { profiles: { id: string }[] }).profiles : [];
      const row = profiles[0] as
        { contextWindow?: number; usageScope?: string; fillUsage?: unknown[] } | undefined;

      expect([row?.contextWindow, row?.usageScope]).toEqual([200_000, 'cache-included']);
      // 非字符串的项被丢掉，而不是原样带进去——那会在拼请求时炸在很远的地方。
      expect(row?.fillUsage).toEqual(['cacheWriteTokens']);
    });
  });

  /*
   * **这里从前有两条用例，测的是 `model.vision` / `model.set-vision` /
   * `model.image-gen` / `model.set-image-gen` 四条 RPC。那四条整条退役了。**
   *
   * 「哪一块能力用哪个模型」不再是主模型配置上的两个具名字段，而是一张通用绑定表，
   * 键由声明它的那个插件包拥有。取代它们的是 `capability.set-model`，用例在
   * `capability-model-rpc.test.ts`——那份同时守着「两块互不干扰」这条原来由这两条
   * 用例守着的判据。
   */
});
