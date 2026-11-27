/** 通用界面初稿承载器：目录、标题与位置由 URL 指定，只有本地夹具，不连接宿主。 */
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { initialState } from '@/app/composition/app-state.js';
import { applyFrame, emptyTranscript } from '@/features/conversation/model/index.js';
import type { ServerFrame } from '@topos/core/protocol';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/ui/markdown.css';
import 'antd/dist/reset.css';
import { selectDraft, type DraftEntry } from './surface-draft-loader.js';
import { DraftControls } from './surface-draft-controls.js';
import './surface-draft-preview.css';

/** 初稿拥有独立内存存储，避免真实壳读取或更新审阅者的持久偏好。 */
for (const key of ['localStorage', 'sessionStorage']) {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (name) => values.get(name) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (name) => {
      values.delete(name);
    },
    setItem: (name, value) => {
      values.set(name, value);
    },
  };
  Object.defineProperty(window, key, { configurable: true, value: storage });
}

/** 自动聚焦保留在初稿层；关闭按钮不作为初始目标，键盘导航仍显示焦点。 */
function installDraftFocus() {
  document.documentElement.dataset.galleryKeyboard = 'false';
  const keyboard = (event: KeyboardEvent) => {
    if (event.key === 'Tab') {
      document.documentElement.dataset.galleryKeyboard = 'true';
    }
  };
  const pointer = () => {
    document.documentElement.dataset.galleryKeyboard = 'false';
  };
  window.addEventListener('keydown', keyboard, true);
  window.addEventListener('pointerdown', pointer, true);
  const observer = new MutationObserver(() => {
    const target = document.querySelector<HTMLElement>(
      '[data-plugin-surface-root] input:not([disabled]), [data-plugin-surface-root] textarea:not([disabled]), [data-plugin-surface-root] button:not([disabled])',
    );
    if (target && target.closest('[hidden], [inert]') === null) {
      observer.disconnect();
      target.focus({ preventScroll: true });
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    window.removeEventListener('keydown', keyboard, true);
    window.removeEventListener('pointerdown', pointer, true);
  };
}

export function mountDraftPreview(entries: readonly DraftEntry[]) {
  const query = new URLSearchParams(location.search);
  const { entry: chosenEntry, scene } = selectDraft(entries, query);

  const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
  const title = scene.title;
  const placement = scene.placement;
  const owner = '@fixture/draft-surface';
  const surfaceId = 'draft-surface';
  const entry = new URL(chosenEntry.module.previewEntryUrl, location.origin);
  if (entry.origin !== location.origin) {
    throw new Error('初稿入口必须与预览壳同源。');
  }
  const workspaces = [{ id: '产品资料', name: '产品资料' }];
  const models: readonly ListedModel[] = [
    {
      id: '常用模型',
      channelId: '本机模型来源',
      channelDisplayName: '本机来源',
      displayName: '默认模型',
      remoteModelId: '常用模型',
      purpose: 'chat',
      inputModalities: ['text'],
      outputModalities: ['text'],
      defaults: { purpose: 'chat' },
      references: [],
    },
  ];
  const sessions = [
    {
      sessionId: '项目资料评审',
      workspaceId: '产品资料',
      title: query.get('taskTitle') ?? '整理项目资料',
      phase: 'idle' as const,
      pendingRequests: [],
      createdAt: Date.UTC(2026, 10, 27, 9),
    },
  ];
  const slot =
    (
      {
        tab: 'conversation-tab',
        addon: 'composer-addon',
        overlay: 'conversation-overlay',
      } as Record<string, string>
    )[placement] ?? 'settings';
  const layout = ({ addon: 'popover' } as Record<string, string>)[placement] ?? 'page';
  const catalog = [
    {
      id: owner,
      version: '0.0.1',
      digest: 'local-draft',
      source: 'bundled',
      state: 'active',
      capability: { title, description: '本地界面初稿', icon: null },
      surfaces: [
        {
          id: surfaceId,
          title,
          icon: scene.icon,
          slot,
          layout,
          lifecycle: 'runtime',
          execution: 'embedded',
          settingsPlacement: 'pane',
          settingsGroup: query.get('group') ?? 'preferences',
          description: '本地界面初稿',
          settingsOrder: 100,
        },
      ],
    },
  ];
  const answers: Record<string, unknown> = {
    'task-island.preferences.get': { enabled: false, position: 'top', display: 'main' },
    'task-status.snapshot': {
      epoch: 'local-draft',
      revision: 0,
      connected: true,
      incompleteWorkspaceIds: [],
      items: [],
    },
    'storage.protection.publish': {},
    'workspace.select': {},
    'desktop.remember-workspace': {},
    'plugin.commands': { commands: [], rejected: [] },
    'expert.list': [],
    'desktop.background.read': [],
    'desktop.behavior.read': {},
    'desktop.shortcuts.migrate': { bindings: DEFAULT_APP_SHORTCUTS },
    'desktop.privacy.register': { phase: 'visible', generation: 0 },
    'desktop.privacy.read': { phase: 'visible', generation: 0 },
    'desktop.privacy.unregister': {},
    'desktop.privacy.input': { snapshot: { phase: 'visible', generation: 0 } },
    'appearance.theme-packs': [],
    'workspace.list': workspaces,
    'model.list': {
      currentId: '常用模型',
      profiles: models,
      channels: [
        {
          id: '本机模型来源',
          displayName: '本机来源',
          protocol: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:8080/v1',
          auth: 'bearer',
          apiKeySet: true,
        },
      ],
    },
    'desktop.settings': {
      displayName: '林宁',
      rememberedWorkspaceId: '产品资料',
      appearance: { ...DEFAULT_APPEARANCE, scheme, schemePreference: scheme },
    },
    'session.list': sessions,
    'session.list-all': sessions,
    'plugin.list': catalog,
    'summon.list': { experts: [], groups: [] },
    'summon.current': { summoned: null },
  };
  const bridge = {
    previewOrigin: location.origin,
    async call(method: string) {
      if (method === 'plugin.surface.open') {
        return {
          path: `${entry.pathname}${entry.search}`,
          nonce: 'draft',
          sessionToken: 'draft',
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        };
      }
      if (method.startsWith('plugin.surface.')) {
        return {};
      }
      if (Object.hasOwn(answers, method)) {
        return answers[method];
      }
      throw new Error('当前初稿没有连接此能力。');
    },
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: new Promise<void>(() => undefined),
  };
  const frames = [
    {
      type: 'notice',
      code: 'REPLAY_USER',
      level: 'info',
      message: '请整理这份项目资料，生成一份可供审阅的摘要。',
    },
    {
      type: 'message.delta',
      channel: 'answer',
      text: '已整理项目目标、交付范围与待确认事项。\n\n当前结果已保留在此任务中，您可以继续补充资料或调整要求。',
    },
  ];
  const transcript = frames.reduce(
    (state, event, index) =>
      applyFrame(state, {
        v: 2,
        runId: 'draft-run',
        seq: index + 1,
        ts: index + 1,
        kind: 'event',
        event,
      } as ServerFrame),
    emptyTranscript(),
  );

  /** 只在夹具中通过真实入口展开指定位置；不向产品组件增加初稿专用状态。 */
  function openPlacement() {
    if (placement === 'settings') {
      return;
    }
    const observer = new MutationObserver(open);
    let expanded = false;
    function open() {
      if (placement === 'tab') {
        if (!expanded) {
          const toggle = document.querySelector<HTMLButtonElement>('[data-inspector-toggle]');
          if (toggle) {
            expanded = true;
            toggle.click();
          }
        }
        const tab = [...document.querySelectorAll<HTMLButtonElement>('[data-inspector-tab]')].find(
          (node) => node.dataset.inspectorTab === `plugin:${owner}:${surfaceId}`,
        );
        if (tab && tab.closest('[hidden]') === null) {
          observer.disconnect();
          tab.click();
        }
      } else {
        const selector = '[data-composer-addon-trigger]';
        const button = [...document.querySelectorAll<HTMLButtonElement>(selector)].find(
          (node) =>
            node.getAttribute('aria-label') === `打开${title}` ||
            node.title === title ||
            node.getAttribute('aria-label') === title,
        );
        if (button) {
          observer.disconnect();
          button.click();
        }
      }
    }
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['hidden'],
    });
    open();
    window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  }
  openPlacement();
  const disposeFocus = installDraftFocus();
  const root = createRoot(document.getElementById('root') as HTMLElement);
  root.render(
    <>
      <App
        bridge={bridge}
        workspaces={workspaces}
        models={models}
        currentModelId="draft-model"
        transcript={transcript}
        initial={{
          ...initialState(),
          scheme,
          schemePreference: scheme,
          workspaceId: '产品资料',
          currentSessionId: '项目资料评审',
          route: 'transcript',
          sessions,
          overlay: placement === 'settings' ? 'settings' : 'none',
          settingsPane: `plugin:${owner}:${surfaceId}`,
        }}
      />
      <DraftControls entries={entries} entry={chosenEntry} scene={scene} scheme={scheme} />
    </>,
  );
  return () => {
    disposeFocus();
    root.unmount();
  };
}
