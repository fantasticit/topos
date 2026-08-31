import type { UiCatalog, UiCatalogProvider, UiServicesFactory } from '@topos/ui-extension';

import type { AppAction } from './app-state.js';
import type { HostBridge } from './host-bridge.js';
import { asModelDoc, asWorkspaces } from './host-parse.js';
import { capabilityRowsOf } from './capability-commands.js';
import { MAIN_ROUTES, type MainRoute } from './nav.js';
import { uiTextEditor } from './ui-text-editor.js';
import { uiMessageEditor } from './ui-message-editor.js';
import { uiSourceEditor } from './ui-source-editor.js';
import { createUiConfiguration } from './ui-configuration.js';
import { appUiModuleHost, appPresentations, appUiExtensions } from './ui-extensions.js';
import { createUiInlineText } from './ui-inline-text.js';
import { createUiMarkdown } from './ui-markdown.js';
import { createUiSessionEvents } from './ui-session-events.js';
import { createUiAvatar } from './ui-avatar.js';
import { pickArchivePath } from './pick-archive.js';
import { pickFolderPath } from './pick-folder.js';

function catalogProvidersOf(value: unknown): readonly UiCatalogProvider[] {
  if (!Array.isArray(value)) {
    throw new Error('扩展目录返回了无法识别的数据。请重新连接后台服务后重试。');
  }
  return value.map((entry: unknown) => {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('owner' in entry) ||
      typeof entry.owner !== 'string' ||
      entry.owner.trim() === '' ||
      !('items' in entry)
    ) {
      throw new Error('扩展目录缺少来源信息。请重新连接后台服务后重试。');
    }
    return { owner: entry.owner, items: entry.items };
  });
}

function catalogOf(bridge: HostBridge): UiCatalog {
  return {
    workspaces: async () => asWorkspaces(await bridge.call('workspace.list')),
    models: async () =>
      asModelDoc(await bridge.call('model.list')).profiles.map(({ id, displayName }) => ({
        id,
        displayName,
      })),
    query: async (group, params = {}) =>
      catalogProvidersOf(await bridge.call('plugin.catalog', { group, params })),
    capabilities: async () =>
      capabilityRowsOf(await bridge.call('capability.list')).map(({ id, enabled }) => ({
        id,
        enabled,
      })),
  };
}

/** 私有 bridge 留在宿主；插件只得到固定目录代理和严格 owner 命名空间控制面。 */
export function createUiServices(
  bridge: HostBridge | undefined,
  dispatch: (action: AppAction) => void,
  onError?: (owner: string, error: unknown) => void,
): UiServicesFactory {
  const catalog = bridge === undefined ? undefined : catalogOf(bridge);
  const factory: UiServicesFactory = (owner) => ({
    messageEditor: uiMessageEditor,
    inlineText: createUiInlineText(factory),
    presentation: { assignee: (key) => appPresentations.assignee(key) },
    configuration: createUiConfiguration(
      bridge,
      appUiModuleHost.module(owner)?.configurationNamespaces ?? [],
    ),
    textEditor: uiTextEditor,
    sourceEditor: uiSourceEditor,
    markdown: createUiMarkdown(factory),
    files: {
      pickDirectory: () => pickFolderPath(window),
      pickArchive: () => pickArchivePath(window),
    },
    catalog,
    avatar: catalog === undefined ? undefined : createUiAvatar(catalog),
    events:
      bridge === undefined
        ? undefined
        : createUiSessionEvents(bridge, (error) => onError?.(owner, error)),
    navigation: {
      openOwner: (target) => {
        const tab = appUiExtensions
          .list('panes.tab', 'root')
          .find((entry) => entry.owner === target);
        if (tab === undefined) {
          throw new Error('该插件没有可用的管理页面。请确认插件已启用后重试。');
        }
        dispatch({ type: 'route', route: 'connectors', input: { tab: tab.id } });
      },
      insertReference: (reference) => dispatch({ type: 'compose-reference', reference }),
      openReference: async (sourceKey, item) => {
        const source = appUiExtensions.keyed('mention.source', sourceKey);
        if (source?.open === undefined) {
          throw new Error('当前没有可打开该引用的扩展。请启用对应插件后重试。');
        }
        await source.open(item, { owner: source.owner, services: factory(source.owner) });
      },
      compose: ({ text }) => dispatch({ type: 'compose-prompt', text }),
      openSettings: () => dispatch({ type: 'open-settings' }),
      openRoute: (route, input) => {
        if (!(MAIN_ROUTES as readonly string[]).includes(route) && !route.startsWith('plugin:')) {
          throw new Error(`无法打开未注册的应用路由：${route}`);
        }
        dispatch({ type: 'route', route: route as MainRoute, input });
      },
    },
    ...(bridge === undefined
      ? {}
      : {
          control: {
            async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
              if (!method.startsWith(`${owner}.`)) {
                throw new Error(`UI control 方法不属于当前 owner ${owner}：${method}`);
              }
              return params === undefined ? bridge.call(method) : bridge.call(method, params);
            },
          },
        }),
  });
  return factory;
}
