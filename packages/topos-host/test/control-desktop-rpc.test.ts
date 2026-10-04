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
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { catalogContribution } from '@topos/plugin-node-api';

import { dispatchControl } from '@/control.js';
import { readDesktopConfig } from '@/desktop-config.js';
import { userPromptsDir } from '@/user-prompt.js';

import { openWorkspace, withHost } from './support.js';

let nextId = 0;
const FIXTURE_APPEARANCE_CATALOG = 'fixture-appearance-packs';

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

describe('桌面状态经控制面写下去', () => {
  it('外观主题包只经标准提供方聚合，空目录明确降级为空清单', async () => {
    const registry = createPluginContributionRegistry();
    const handle = vi.fn(async () => [{ id: 'fixture-theme', name: '夹具主题' }]);
    registry.register(
      { id: '@fixture/appearance-provider', version: '1.0.0', generation: 1 },
      'catalog',
      FIXTURE_APPEARANCE_CATALOG,
      catalogContribution({ read: handle }),
    );
    const catalog = [
      {
        manifest: {
          id: '@fixture/appearance-provider',
          version: '1.0.0',
          protocol: { major: 1, minor: 0 },
          runtime: { entry: 'dist/plugin.js' },
          capability: {
            key: 'appearance-provider',
            title: '外观提供方',
            description: '测试标准外观主题包提供方。',
            defaultEnabled: true,
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            catalogs: [
              {
                id: FIXTURE_APPEARANCE_CATALOG,
                projectionTarget: 'appearance.theme-packs',
              },
            ],
            surfaces: [],
            appActions: [],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
          },
        },
        source: 'bundled' as const,
        packageRoot: '/fixture/appearance-provider',
        digest: 'sha256:appearance-provider',
        state: 'active' as const,
      },
    ];

    await withHost(
      async (host) => {
        expect(await call(host, 'appearance.theme-packs')).toMatchObject({
          result: [{ id: 'fixture-theme', name: '夹具主题' }],
        });
        expect(handle).toHaveBeenCalledOnce();
      },
      { pluginCatalog: catalog, pluginContributions: registry },
    );
    await withHost(async (host) => {
      expect(await call(host, 'appearance.theme-packs')).toMatchObject({ result: [] });
    });
  });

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
