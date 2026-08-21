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
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { readDesktopConfig } from '@/desktop-config.js';
import { readLock } from '@/session-lock.js';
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
  it('记住工作区、外观、称呼——三样都落进同一份配置，且互不覆盖', async () => {
    await withHost(async (host, home) => {
      await openWorkspace(host);

      await call(host, 'desktop.remember-workspace', { workspaceId: 'w1' });
      await call(host, 'desktop.remember-appearance', {
        scheme: 'dark',
        typeSize: 15,
        font: 'Sans',
        skinId: 'skin-1',
      });
      await call(host, 'desktop.remember-name', { displayName: '老赵' });

      const config = readDesktopConfig(home);
      expect([config.workspaceId, config.displayName]).toEqual(['w1', '老赵']);
      expect(config.appearance).toEqual({
        scheme: 'dark',
        typeSize: 15,
        font: 'Sans',
        skinId: 'skin-1',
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
});

describe('工作区与上传经控制面', () => {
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
});

describe('模型与视觉模型经控制面', () => {
  it('存下的档案带着可选字段一起回来——上下文窗口与计费口径都不许在路上掉', async () => {
    await withHost(async (host) => {
      await call(host, 'model.upsert', {
        id: 'p9',
        displayName: '本机',
        baseUrl: 'http://127.0.0.1:9',
        model: 'demo',
        fillUsage: ['cacheWriteTokens', 42],
        contextWindow: 200_000,
        usageScope: 'cache-included',
      });

      const listed = await call(host, 'model.list');
      const profiles =
        'result' in listed ? (listed.result as { profiles: { id: string }[] }).profiles : [];
      const row = profiles.find((one) => one.id === 'p9') as
        { contextWindow?: number; usageScope?: string; fillUsage?: unknown[] } | undefined;

      expect([row?.contextWindow, row?.usageScope]).toEqual([200_000, 'cache-included']);
      // 非字符串的项被丢掉，而不是原样带进去——那会在拼请求时炸在很远的地方。
      expect(row?.fillUsage).toEqual(['cacheWriteTokens']);
    });
  });

  it('视觉模型是单独一格：设进去、读出来，清空是显式的 null', async () => {
    await withHost(async (host) => {
      await call(host, 'model.upsert', {
        id: 'p9',
        displayName: '本机',
        baseUrl: 'http://127.0.0.1:9',
        model: 'demo',
      });
      const before = await call(host, 'model.vision');
      await call(host, 'model.set-vision', { profileId: 'p9' });
      const after = await call(host, 'model.vision');
      await call(host, 'model.set-vision', {});
      const cleared = await call(host, 'model.vision');

      expect([
        'result' in before ? (before.result as { visionId: unknown }).visionId : 'missing',
        'result' in after ? (after.result as { visionId: unknown }).visionId : 'missing',
        'result' in cleared ? (cleared.result as { visionId: unknown }).visionId : 'missing',
      ]).toEqual([null, 'p9', null]);
    });
  });

  /**
   * 生图是**并列的第二格**，不是视觉那格的别名。共用一格的后果很具体：设置页显示
   * 「已配置」，而第一次生图返回 404（能识图的模型一般也能生图不成立）。
   */
  it('生图模型是并列的第二格：设它不动视觉那格', async () => {
    await withHost(async (host) => {
      for (const id of ['p-see', 'p-draw']) {
        await call(host, 'model.upsert', {
          id,
          displayName: id,
          baseUrl: 'http://127.0.0.1:9',
          model: 'demo',
        });
      }
      await call(host, 'model.set-vision', { profileId: 'p-see' });
      await call(host, 'model.set-image-gen', { profileId: 'p-draw' });
      const vision = await call(host, 'model.vision');
      const drawing = await call(host, 'model.image-gen');
      await call(host, 'model.set-image-gen', {});
      const cleared = await call(host, 'model.image-gen');

      expect([
        'result' in vision ? (vision.result as { visionId: unknown }).visionId : 'missing',
        'result' in drawing ? (drawing.result as { imageGenId: unknown }).imageGenId : 'missing',
        'result' in cleared ? (cleared.result as { imageGenId: unknown }).imageGenId : 'missing',
      ]).toEqual(['p-see', 'p-draw', null]);
    });
  });
});

describe('关停这一档只做它做得对的那部分', () => {
  it('还锁，但不假装能把进程收掉', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s-shut', 'w1');

      const done = await call(host, 'host.shutdown');

      expect('result' in done ? done.result : null).toEqual({ ok: true });
      // 锁真的还回去了：还留在盘上的话，下一个进程会把它当成"上次崩了"。
      expect(await readLock(host.process.docs, 's-shut')).toBeNull();
    });
  });
});
