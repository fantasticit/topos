/**
 * 整壳预览里的输入框工具条浮层扩展（design §23.11）：`?composerAddon=1`。
 *
 * 在预览替身外面再包一层：目录多出一个**合成**插件，它声明一个 `composer-addon` 槽、
 * `popover` 布局的界面，正文是同目录的 `composer-addon-surface.html`（走真的 ui-api 客户端）。
 * App 一侧零改动——平台包里不写任何官方插件的界面或数据（design §20.1）。
 */
type PreviewBridge = {
  call(method: string, params?: unknown): Promise<unknown>;
};

const ENABLED = new URLSearchParams(location.search).get('composerAddon') === '1';
const PLUGIN_ID = 'fixture.composer-meter';
const SURFACE_ID = 'fixture-meter';

const ADDON_PLUGIN = {
  id: PLUGIN_ID,
  version: '0.0.1',
  digest: 'sha256:composer-meter',
  source: 'bundled',
  state: 'active',
  capability: { title: '合成计量', description: '合成插件夹具。', icon: null },
  topics: [],
  surfaces: [
    {
      id: SURFACE_ID,
      title: '合成计量',
      icon: 'database',
      slot: 'composer-addon',
      layout: 'popover',
      lifecycle: 'runtime',
    },
  ],
};

export function withComposerAddon<T extends PreviewBridge>(bridge: T): T {
  if (!ENABLED) {
    return bridge;
  }
  return {
    ...bridge,
    previewOrigin: location.origin,
    async call(method: string, params?: unknown) {
      if (method === 'plugin.list') {
        const rows = (await bridge.call(method, params)) as readonly unknown[];
        return [...rows, ADDON_PLUGIN];
      }
      const target = params as { pluginId?: unknown } | undefined;
      if (method === 'plugin.surface.open' && target?.pluginId === PLUGIN_ID) {
        return {
          path: '/gallery/composer-addon-surface.html?nonce=addon-nonce&generation=1',
          nonce: 'addon-nonce',
          sessionToken: 'addon-session',
          generation: 1,
        };
      }
      if (method === 'plugin.call' && target?.pluginId === PLUGIN_ID) {
        return {};
      }
      return bridge.call(method, params);
    },
  };
}
