import {
  toolExtensionContribution,
  type PluginLifecycleContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { createApprovalsControl } from './approvals-control.js';
import { sensitiveRefs } from './authority/sensitive-refs.js';
import { sessionSites } from './authority/session-sites.js';
import { livePause } from './authority/live-pause.js';
import { HANDOFF_TITLE, LIVE_TITLE, PLUGIN_DESCRIPTION, SETTINGS_TITLE } from './copy.js';
import { createHandoffControl } from './handoff-control.js';
import { HANDOFF_METHODS, HANDOFF_SURFACE_ID } from './handoff-methods.js';
import { createImportControl } from './import-control.js';
import { IMPORT_METHODS } from './import-methods.js';
import { browserKernels } from './kernel-registry.js';
import { createLiveControl } from './live-control.js';
import { LIVE_METHODS, LIVE_SURFACE_ID } from './live-methods.js';
import { createReadinessControl, READINESS_METHOD } from './readiness.js';
import { browserToolExtension } from './runtime.js';
import { createSettingsControl, SETTINGS_METHODS, SITES_METHODS } from './settings-control.js';
import { BROWSER_TOOL_NAME } from './tool/browser-tool.js';
import { handoffBrake } from './tool/handoff.js';

export const LIFECYCLE_ID = 'browser-automation-scope';

/** 设置页界面：与清单 `declares.surfaces` 里的那一项逐字段一致（用例守着）。 */
export const SETTINGS_SURFACE = {
  id: 'browser-automation-settings',
  title: SETTINGS_TITLE,
  icon: 'globe',
  slot: 'settings',
  layout: 'page',
  entry: 'dist/surface-app/embedded.js',
  execution: 'embedded',
  lifecycle: 'runtime',
  settingsPlacement: 'pane',
  settingsGroup: 'data-security',
  settingsOrder: 120,
  description: PLUGIN_DESCRIPTION,
} as const;

/**
 * 接管卡界面：声明在输入请求槽里的独立页面，工具发出的接管请求按插件标识与这个界面标识找到它。
 * 与清单 `declares.surfaces` 里的那一项逐字段一致（用例守着）。
 */
export const HANDOFF_SURFACE = {
  id: HANDOFF_SURFACE_ID,
  title: HANDOFF_TITLE,
  icon: 'globe',
  slot: 'input-request',
  layout: 'inline',
  entry: 'dist/surface-app/handoff/index.html',
  lifecycle: 'runtime',
} as const;

/**
 * 实时画面页签（U30）：对话右侧的一个页签，与设置页同一个打包产物、另一个导出。
 * 与清单 `declares.surfaces` 里的那一项逐字段一致（用例守着）。
 */
export const LIVE_SURFACE = {
  id: LIVE_SURFACE_ID,
  title: LIVE_TITLE,
  icon: 'globe',
  slot: 'conversation-tab',
  layout: 'page',
  lifecycle: 'runtime',
  execution: 'embedded',
  entry: 'dist/surface-app/embedded.js',
  order: 300,
} as const;

/**
 * 会话结束：关掉它的标签页，忘掉它的站点登记、敏感提交预判与接管刹车。浏览器留给同一用户的
 * 其他会话。
 */
async function endSession(sessionId: string): Promise<void> {
  sessionSites.endSession(sessionId);
  sensitiveRefs.endSession(sessionId);
  handoffBrake.endSession(sessionId);
  livePause.endSession(sessionId);
  await browserKernels.endSession(sessionId);
}

const lifecycle: PluginLifecycleContribution = {
  /** 用户作用域失效（切换用户、停用插件、宿主退出）时关掉这个用户的浏览器。 */
  openUser(context) {
    const userId = context.scope.assertActive().id;
    const remove = context.scope.onInvalidate(() => {
      void browserKernels.closeUser(userId);
    });
    return {
      async close() {
        remove();
        await browserKernels.closeUser(userId);
      },
    };
  },
  /** 会话作用域失效或关闭（会话归档、宿主退出）时收回这个会话的标签页。 */
  openSession(context) {
    const sessionId = context.scope.assertActive().id;
    const remove = context.scope.onInvalidate(() => {
      void endSession(sessionId).catch(() => undefined);
    });
    return {
      async close() {
        remove();
        await endSession(sessionId);
      },
    };
  },
};

const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'tool',
      BROWSER_TOOL_NAME,
      toolExtensionContribution(browserToolExtension()),
    );
    registrar.register('control', READINESS_METHOD, createReadinessControl());
    const settings = createSettingsControl();
    for (const method of SETTINGS_METHODS) {
      registrar.register('control', method, settings);
    }
    const handoff = createHandoffControl();
    for (const method of HANDOFF_METHODS) {
      registrar.register('control', method, handoff);
    }
    const approvals = createApprovalsControl();
    for (const method of SITES_METHODS) {
      registrar.register('control', method, approvals);
    }
    const importing = createImportControl();
    for (const method of IMPORT_METHODS) {
      registrar.register('control', method, importing);
    }
    const live = createLiveControl();
    for (const method of LIVE_METHODS) {
      registrar.register('control', method, live);
    }
    registrar.register('surface', SETTINGS_SURFACE.id, {
      definition: SETTINGS_SURFACE,
      entry: SETTINGS_SURFACE.entry,
      export: 'mountBrowserSettings',
    });
    registrar.register('surface', HANDOFF_SURFACE.id, {
      definition: HANDOFF_SURFACE,
      entry: HANDOFF_SURFACE.entry,
      export: 'mountHandoffSurface',
    });
    registrar.register('surface', LIVE_SURFACE.id, {
      definition: LIVE_SURFACE,
      entry: LIVE_SURFACE.entry,
      export: 'mountLiveView',
    });
    registrar.register('lifecycle', LIFECYCLE_ID, lifecycle);
  },
};

export default plugin;
