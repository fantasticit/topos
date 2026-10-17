import {
  ownerBoundModelToolExtensionContribution,
  runInterceptorContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import {
  WEB_FETCH_EVENT,
  WEB_SEARCH_EVENT,
  WEB_SEARCH_REQUEST_EVENT,
  fetchReplayEntry,
  searchReplayEntry,
} from './events.js';
import {
  WEB_RUN_CONTRIBUTION,
  WEB_SEARCH_MODEL_SLOT,
  webRunContribution,
  webToolExtension,
} from './runtime.js';
import { WEB_READINESS_METHOD, webReadinessControl } from './readiness.js';
import { webSearchCardInterceptor } from './search-card.js';
import { WEB_SETTINGS_METHODS, WEB_SETTINGS_SURFACE } from './settings-contract.js';
import { webSettingsControl } from './settings-control.js';
import { WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME } from './types.js';

/**
 * 两件工具共用**同一个** owner-bound 贡献：平台按贡献对象分组，只求值一次，按 manifest
 * 声明核对返回的工具名。搜索槽没绑档案时贡献只交回 `web_fetch`。
 */
const tools = ownerBoundModelToolExtensionContribution(WEB_SEARCH_MODEL_SLOT.key, (binding) =>
  webToolExtension(binding),
);

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', WEB_FETCH_TOOL_NAME, tools);
    registrar.register('tool', WEB_SEARCH_TOOL_NAME, tools);
    registrar.register('run', WEB_RUN_CONTRIBUTION, webRunContribution);
    registrar.register('control', WEB_READINESS_METHOD, webReadinessControl);
    for (const method of WEB_SETTINGS_METHODS) {
      registrar.register('control', method, webSettingsControl);
    }
    registrar.register(
      'interceptor',
      webSearchCardInterceptor.id,
      runInterceptorContribution(webSearchCardInterceptor),
    );
    registrar.register(
      'surface',
      WEB_SETTINGS_SURFACE.id,
      Object.freeze({
        definition: WEB_SETTINGS_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    registrar.register('event', WEB_FETCH_EVENT, { replayEntry: fetchReplayEntry });
    registrar.register('event', WEB_SEARCH_EVENT, { replayEntry: searchReplayEntry });
    registrar.register('event', WEB_SEARCH_REQUEST_EVENT, { replayEntry: searchReplayEntry });
  },
});

export default plugin;
