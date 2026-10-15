/**
 * 整壳预览里的会话检视分区（S-APP-06）：`?inspector=ready|loading|failed|disabled`。
 *
 * 在预览替身外面再包一层：目录多出一个合成插件，它声明一个 conversation-inspector
 * 分区，界面是同目录的 `inspector-section-fixture.html`。App 一侧零改动——这正是要看的。
 */
type PreviewBridge = {
  call(method: string, params?: unknown): Promise<unknown>;
  subscribe(listener: (envelope: never) => void): () => void;
};

const MODE = new URLSearchParams(location.search).get('inspector');
const SCHEME = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
/** `disabled` 档：先以可用状态出现，再在这段时间后停用，演「本次打开期间刚停用」。 */
const DISABLE_AFTER_MS = 1_500;

function sectionPlugin(state: string) {
  return {
    id: 'fixture.inspector-section',
    version: '0.0.1',
    digest: 'sha256:inspector-section',
    source: 'bundled',
    state,
    capability: { title: '示例分区', description: '合成插件夹具。', icon: null },
    topics: [],
    surfaces: [
      {
        id: 'fixture-section',
        title: '示例分区',
        icon: 'list',
        slot: 'conversation-inspector',
        layout: 'inline',
        lifecycle: 'runtime',
        order: 250,
        visibleWhen: 'always',
      },
    ],
  };
}

export function withInspectorSections<T extends PreviewBridge>(bridge: T): T {
  if (MODE === null) {
    return bridge;
  }
  let state = 'active';
  const listeners = new Set<(envelope: never) => void>();
  if (MODE === 'disabled') {
    setTimeout(() => {
      state = 'disabled';
      for (const listener of listeners) {
        listener({ type: 'catalog', change: 'plugins' } as never);
      }
    }, DISABLE_AFTER_MS);
  }
  return {
    ...bridge,
    previewOrigin: location.origin,
    subscribe(listener: (envelope: never) => void) {
      listeners.add(listener);
      const inner = bridge.subscribe(listener);
      return () => {
        listeners.delete(listener);
        inner();
      };
    },
    async call(method: string, params?: unknown) {
      if (method === 'plugin.list') {
        const rows = (await bridge.call(method, params)) as readonly unknown[];
        return [...rows, sectionPlugin(state)];
      }
      if (method === 'plugin.surface.open') {
        if (MODE === 'failed') {
          throw new Error('预览：分区会话未能打开');
        }
        const query = new URLSearchParams({
          nonce: 'preview-nonce',
          generation: '1',
          surface: 'fixture-section',
          scheme: SCHEME,
          variant: MODE === 'loading' ? 'silent' : 'ready',
        });
        return {
          path: `/gallery/inspector-section-fixture.html?${query.toString()}`,
          nonce: 'preview-nonce',
          sessionToken: 'preview-session',
          generation: 1,
        };
      }
      return bridge.call(method, params);
    },
  };
}
