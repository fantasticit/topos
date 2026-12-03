import type {
  PluginLifecycleContribution,
  PluginRegistrar,
  ToposPluginModule,
} from '@topos/plugin-node-api';
import { browserKernels } from './kernel-registry.js';

export const LIFECYCLE_ID = 'browser-automation-scope';

/** 用户作用域失效（切换用户、停用插件、宿主退出）时关掉这个用户的浏览器。 */
const lifecycle: PluginLifecycleContribution = {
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
};

const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    registrar.register('lifecycle', LIFECYCLE_ID, lifecycle);
  },
};

export default plugin;
