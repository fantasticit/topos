/**
 * 插件前端资源这条路，页面这一侧。
 *
 * 最后那一组用例**刻意钉的是"没有隔离"这个事实**，不是它的反面。理由写在
 * `plugin-surface.ts` 的文件头：留下一个看起来像隔离的东西比没有更糟。将来真做了
 * 隔离，那几条会红——那时改它们的人必须同时面对文件头那份裁决，而不是顺手删掉。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  disposePluginSurface,
  loadPluginSurfaces,
  pluginAssetUrl,
  PLUGIN_ASSET_SCHEME,
  PLUGIN_SURFACE_ISOLATION,
  PLUGIN_UI_ENTRY,
} from '@/plugin-surface.js';
import { appUiExtensions } from '@/ui-extensions.js';

function entry(
  id: string,
  state: 'unknown' | 'changed' | 'trusted',
  loaded: boolean,
): { id: string; state: 'unknown' | 'changed' | 'trusted'; loaded: boolean } {
  return { id, state, loaded };
}

/** WebView2 的 UA 一定说得出 `Windows NT`；Tauri 不改 UA。 */
const WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0';
const MACOS_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const LINUX_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const SCHEME_ORIGIN = `${PLUGIN_ASSET_SCHEME}://localhost`;
const WEBVIEW2_ORIGIN = `http://${PLUGIN_ASSET_SCHEME}.localhost`;
const UI_MODULE = { activateUi: () => undefined };

/**
 * 换掉这一页的 UA。
 *
 * 写成自有属性、恢复时删掉它——原型上那个 getter 就重新露出来，不必自己存一份。
 */
function useUserAgent(value: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value, configurable: true });
}

afterEach(() => {
  delete (window.navigator as { userAgent?: string }).userAgent;
});

/**
 * **两种形态都得断。**
 *
 * Tauri 的自定义协议在 Windows 上不是 `<scheme>://localhost`——WebView2 不认自定义
 * scheme，壳把它映射成 `http://<scheme>.localhost`。Rust 侧的 `plugin_asset_path`、
 * CSP 的四条指令都是两种都认的；只有页面这一侧的生产者曾经恒拼一种。
 *
 * 于是这一组用例里最要紧的是那条**反向**断言：两个形态不许收敛成同一条 URL。
 * 只钉单一形态的用例，正好是把「一个平台上插件资源整体 404」这个 bug 钉成规格
 * ——改成对的实现它反而会红。
 */
describe('资源 URL', () => {
  it('macOS / Linux 的 webview 上走自定义协议，路径与 sidecar 那条路由对得上', () => {
    useUserAgent(MACOS_UA);
    expect(pluginAssetUrl('demo', 'ui/index.js')).toBe(
      `${SCHEME_ORIGIN}/plugin-asset/demo/ui%2Findex.js`,
    );
    useUserAgent(LINUX_UA);
    expect(pluginAssetUrl('demo', 'ui/index.js')).toBe(
      `${SCHEME_ORIGIN}/plugin-asset/demo/ui%2Findex.js`,
    );
  });

  it('Windows 的 WebView2 上换的是**源**：自定义 scheme 被映射成子域名', () => {
    useUserAgent(WINDOWS_UA);
    expect(pluginAssetUrl('demo', 'ui/index.js')).toBe(
      `${WEBVIEW2_ORIGIN}/plugin-asset/demo/ui%2Findex.js`,
    );
  });

  it('**两个形态不许收敛成一个**，且换的只有源、路径一字不差', () => {
    useUserAgent(WINDOWS_UA);
    const onWindows = pluginAssetUrl('demo', PLUGIN_UI_ENTRY);
    useUserAgent(MACOS_UA);
    const onMac = pluginAssetUrl('demo', PLUGIN_UI_ENTRY);

    expect(onWindows).not.toBe(onMac);
    expect(onWindows.startsWith(`${PLUGIN_ASSET_SCHEME}:`)).toBe(false);
    expect(onMac.startsWith('http:')).toBe(false);
    // `/plugin-asset/` 之后那一段是 Rust 侧 `plugin_asset_path` 取走的东西，
    // 两个平台上必须是同一段，否则 sidecar 那边的边界判定要分两套。
    expect(onWindows.split('/plugin-asset/')[1]).toBe(onMac.split('/plugin-asset/')[1]);
  });

  it('**URL 上只有两段结构**：斜杠与 `..` 都编掉，传输过程改写不了这条请求', () => {
    // 两个平台各来一遍：编码这条规矩不随源变。
    for (const ua of [MACOS_UA, WINDOWS_UA]) {
      useUserAgent(ua);
      expect(pluginAssetUrl('a/b', 'ui/x.js')).toContain('/plugin-asset/a%2Fb/ui%2Fx.js');
      // `..` 不再是一个路径段，于是 WebView 的 URL 规范化对它无从下手。
      expect(pluginAssetUrl('demo', '../secret.js')).toContain('/plugin-asset/demo/..%2Fsecret.js');
      expect(pluginAssetUrl('demo', '../secret.js')).not.toContain('/../');
    }
  });

  it('认不出平台时落自定义协议那一形态，**不落 http**——那一边会真的出网', () => {
    useUserAgent('Mozilla/5.0 (something nobody has seen)');
    expect(pluginAssetUrl('demo', PLUGIN_UI_ENTRY).startsWith(SCHEME_ORIGIN)).toBe(true);
  });
});

describe('把已授信插件的前端资源拉进页面', () => {
  it('模块必须显式导出 activateUi，注册内容随插件 dispose 一起撤销', async () => {
    const outcomes = await loadPluginSurfaces({
      plugins: [entry('demo', 'trusted', true)],
      probe: async () => 200,
      importModule: async () => ({
        activateUi: (registrar: Parameters<Parameters<typeof appUiExtensions.activate>[1]>[0]) => {
          registrar.register('nav.item', {
            id: 'demo:main',
            label: 'Demo',
            route: 'plugin:demo:main',
            mount: () => undefined,
          });
        },
      }),
    });

    expect(outcomes[0]?.loaded).toBe(true);
    expect(appUiExtensions.list('nav.item').some((one) => one.owner === 'demo')).toBe(true);
    disposePluginSurface('demo');
    expect(appUiExtensions.list('nav.item').some((one) => one.owner === 'demo')).toBe(false);
  });

  it('只有顶层副作用、没有 activateUi 的模块不算加载成功', async () => {
    const outcomes = await loadPluginSurfaces({
      plugins: [entry('implicit', 'trusted', true)],
      probe: async () => 200,
      importModule: async () => ({}),
    });

    expect(outcomes[0]).toMatchObject({ pluginId: 'implicit', loaded: false, absent: false });
    expect(outcomes[0]?.reason).toContain('activateUi');
  });

  it('批过且装上了的才去拉，且拉的是约定的那个入口', async () => {
    const asked: string[] = [];
    await loadPluginSurfaces({
      plugins: [entry('yes', 'trusted', true)],
      probe: async () => 200,
      importModule: async (url) => {
        asked.push(url);
        return UI_MODULE;
      },
    });
    expect(asked).toEqual([pluginAssetUrl('yes', PLUGIN_UI_ENTRY)]);
  });

  it('**敲的那条 URL 随 webview 走**：Windows 上探与 import 都走 WebView2 那个源', async () => {
    useUserAgent(WINDOWS_UA);
    const probed: string[] = [];
    const imported: string[] = [];
    await loadPluginSurfaces({
      plugins: [entry('demo', 'trusted', true)],
      probe: async (url) => {
        probed.push(url);
        return 200;
      },
      importModule: async (url) => {
        imported.push(url);
        return UI_MODULE;
      },
    });
    expect(probed).toEqual([`${WEBVIEW2_ORIGIN}/plugin-asset/demo/ui%2Findex.js`]);
    // 探一条、import 另一条是最难查的一种错：探得通，然后 import 出一个没有形状的
    // TypeError。两者必须是同一条。
    expect(imported).toEqual(probed);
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
        return UI_MODULE;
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
        return UI_MODULE;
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
        return UI_MODULE;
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
        return UI_MODULE;
      },
    });
    expect(reached).toEqual(['object', 'function']);
  });

  it('动态 import 只接收 URL，界面注册表经 activateUi 显式传入', async () => {
    const args: unknown[][] = [];
    await loadPluginSurfaces({
      plugins: [entry('demo', 'trusted', true)],
      probe: async () => 200,
      importModule: vi.fn(async (...rest: unknown[]) => {
        args.push(rest);
        return UI_MODULE;
      }),
    });
    // 动态 import 只递 URL；注册能力由模块显式导出的 activateUi 接收。
    expect(args).toEqual([[pluginAssetUrl('demo', PLUGIN_UI_ENTRY)]]);
  });
});
