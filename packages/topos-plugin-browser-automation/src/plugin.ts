import {
  toolExtensionContribution,
  type PluginLifecycleContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { sessionSites } from './authority/session-sites.js';
import { browserKernels } from './kernel-registry.js';
import { createReadinessControl, READINESS_METHOD } from './readiness.js';
import { browserToolExtension } from './runtime.js';
import { BROWSER_TOOL_NAME } from './tool/browser-tool.js';

export const LIFECYCLE_ID = 'browser-automation-scope';

/** 会话结束：关掉它的标签页，忘掉它的站点登记。浏览器留给同一用户的其他会话。 */
async function endSession(sessionId: string): Promise<void> {
  sessionSites.endSession(sessionId);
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
    registrar.register('lifecycle', LIFECYCLE_ID, lifecycle);
  },
};

export default plugin;
