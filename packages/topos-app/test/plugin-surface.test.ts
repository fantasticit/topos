/**
 * 插件前端资源这条路，页面这一侧。
 *
 * 最后那一组用例**刻意钉的是"没有隔离"这个事实**，不是它的反面。理由写在
 * `plugin-surface.ts` 的文件头：留下一个看起来像隔离的东西比没有更糟。将来真做了
 * 隔离，那几条会红——那时改它们的人必须同时面对文件头那份裁决，而不是顺手删掉。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  loadPluginSurfaces,
  pluginAssetUrl,
  PLUGIN_ASSET_SCHEME,
  PLUGIN_SURFACE_ISOLATION,
  PLUGIN_UI_ENTRY,
} from '@/plugin-surface.js';

function entry(
  id: string,
  state: 'unknown' | 'changed' | 'trusted',
  loaded: boolean,
): { id: string; state: 'unknown' | 'changed' | 'trusted'; loaded: boolean } {
  return { id, state, loaded };
}

describe('资源 URL', () => {
  it('走自定义协议，路径与 sidecar 那条路由对得上', () => {
    expect(pluginAssetUrl('demo', 'ui/index.js')).toBe(
      `${PLUGIN_ASSET_SCHEME}://localhost/plugin-asset/demo/ui%2Findex.js`,
    );
  });

  it('**URL 上只有两段结构**：斜杠与 `..` 都编掉，传输过程改写不了这条请求', () => {
    expect(pluginAssetUrl('a/b', 'ui/x.js')).toBe(
      `${PLUGIN_ASSET_SCHEME}://localhost/plugin-asset/a%2Fb/ui%2Fx.js`,
    );
    // `..` 不再是一个路径段，于是 WebView 的 URL 规范化对它无从下手。
    expect(pluginAssetUrl('demo', '../secret.js')).toBe(
      `${PLUGIN_ASSET_SCHEME}://localhost/plugin-asset/demo/..%2Fsecret.js`,
    );
    expect(pluginAssetUrl('demo', '../secret.js')).not.toContain('/../');
  });
});

describe('把已授信插件的前端资源拉进页面', () => {
  it('批过且装上了的才去拉，且拉的是约定的那个入口', async () => {
    const asked: string[] = [];
    await loadPluginSurfaces({
      plugins: [entry('yes', 'trusted', true)],
      probe: async () => 200,
      importModule: async (url) => {
        asked.push(url);
      },
    });
    expect(asked).toEqual([pluginAssetUrl('yes', PLUGIN_UI_ENTRY)]);
  });

  it('没批过的、内容变了的、这个进程里没装上的，一条 URL 都不去敲', async () => {
    const asked: string[] = [];
    const outcomes = await loadPluginSurfaces({
      plugins: [
        entry('unknown', 'unknown', true),
        entry('changed', 'changed', true),
        entry('not-loaded', 'trusted', false),
      ],
      probe: async () => 200,
      importModule: async (url) => {
        asked.push(url);
      },
    });
    expect(asked).toEqual([]);
    expect(outcomes).toEqual([]);
  });

  it('一个插件的顶层代码抛了，其余照拉——三方代码抛出是常态', async () => {
    const outcomes = await loadPluginSurfaces({
      plugins: [entry('bad', 'trusted', true), entry('good', 'trusted', true)],
      probe: async () => 200,
      importModule: async (url) => {
        if (url.includes('bad')) {
          throw new Error('顶层就炸了');
        }
      },
    });
    expect(outcomes.map((one) => [one.pluginId, one.loaded])).toEqual([
      ['bad', false],
      ['good', true],
    ]);
    expect(outcomes[0]?.reason).toContain('顶层就炸了');
  });

  it('每一条结局都报出去——没加载的插件不许人间蒸发', async () => {
    const seen: string[] = [];
    await loadPluginSurfaces({
      plugins: [entry('a', 'trusted', true), entry('b', 'trusted', true)],
      probe: async () => 200,
      importModule: async (url) => {
        if (url.includes('b')) {
          throw new Error('没有这个资源');
        }
      },
      onOutcome: (outcome) => {
        seen.push(`${outcome.pluginId}:${String(outcome.loaded)}`);
      },
    });
    expect(seen).toEqual(['a:true', 'b:false']);
  });

  it('**没有前端资源不是故障**：探到 404 就当它没有，且一行代码都不去 import', async () => {
    const imported: string[] = [];
    const outcomes = await loadPluginSurfaces({
      plugins: [entry('headless', 'trusted', true)],
      probe: async () => 404,
      importModule: async (url) => {
        imported.push(url);
      },
    });
    expect(imported).toEqual([]);
    expect(outcomes).toEqual([{ pluginId: 'headless', loaded: false, absent: true }]);
  });

  it('403 是故障，且与"没有"分得开——用户据此知道该去插件页点头', async () => {
    const outcomes = await loadPluginSurfaces({
      plugins: [entry('stale', 'trusted', true)],
      probe: async () => 403,
      importModule: async () => undefined,
    });
    expect(outcomes[0]?.absent).toBe(false);
    expect(outcomes[0]?.reason).toContain('403');
  });

  it('探这一步自己抛了也算故障，不当成"它没有资源"', async () => {
    const outcomes = await loadPluginSurfaces({
      plugins: [entry('offline', 'trusted', true)],
      probe: async () => {
        throw new Error('壳还没起来');
      },
      importModule: async () => undefined,
    });
    expect(outcomes[0]).toMatchObject({ loaded: false, absent: false });
    expect(outcomes[0]?.reason).toContain('壳还没起来');
  });

  it('顺序加载，不并发——后一个插件可能引前一个挂上的东西', async () => {
    const order: string[] = [];
    await loadPluginSurfaces({
      plugins: [entry('first', 'trusted', true), entry('second', 'trusted', true)],
      probe: async () => 200,
      importModule: async (url) => {
        const name = url.includes('first') ? 'first' : 'second';
        order.push(`start:${name}`);
        await Promise.resolve();
        order.push(`end:${name}`);
      },
    });
    expect(order).toEqual(['start:first', 'end:first', 'start:second', 'end:second']);
  });
});

describe('这条路上没有隔离——把它钉成事实，不是钉成愿望', () => {
  it('隔离档位就是 `none`。改这个值的人得先真的做出一层隔离来', () => {
    expect(PLUGIN_SURFACE_ISOLATION).toBe('none');
  });

  it('插件模块与应用同 realm：它拿得到 `document`，也拿得到 `globalThis`', async () => {
    const reached: string[] = [];
    await loadPluginSurfaces({
      plugins: [entry('demo', 'trusted', true)],
      /*
       * 这里模拟的是 `import()` 真实的语义：模块体在**当前 realm** 里求值。
       * 断言它够得着 `document` 与 `globalThis`，是在把"没有隔离"写成一条会红的
       * 用例——而不是写成一句可以被忽略的注释。
       */
      probe: async () => 200,
      importModule: async () => {
        reached.push(typeof document);
        reached.push(typeof globalThis.fetch);
      },
    });
    expect(reached).toEqual(['object', 'function']);
  });

  it('加载器不往插件手里递 bridge——这一刀不定义插件侧的 UI API', async () => {
    const args: unknown[][] = [];
    await loadPluginSurfaces({
      plugins: [entry('demo', 'trusted', true)],
      probe: async () => 200,
      importModule: vi.fn(async (...rest: unknown[]) => {
        args.push(rest);
      }),
    });
    // **只递了一个 URL。** 多递任何东西（bridge、注册表、座位表）都等于当场定义了
    // 一个插件侧 API，而座位目录与组件注册是下一波的事。
    expect(args).toEqual([[pluginAssetUrl('demo', PLUGIN_UI_ENTRY)]]);
  });
});
