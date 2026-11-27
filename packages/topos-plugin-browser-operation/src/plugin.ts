import { SURFACES } from './browser.js';
import type {
  PluginLifecycleContribution,
  PluginRegistrar,
  ToposPluginModule,
} from '@topos/plugin-node-api';
import { BROWSER_METHODS, createBrowserControl } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    registrar.register('surface', SURFACES[0].id, {
      definition: SURFACES[0],
      entry: 'dist/surface-app/embedded.js',
      export: 'mountBrowserSettings',
    });
    registrar.register('surface', SURFACES[1].id, {
      definition: SURFACES[1],
      entry: 'dist/surface-app/embedded.js',
      export: 'mountBrowserTask',
    });

    const runtime = createBrowserControl();
    for (const method of BROWSER_METHODS) {
      registrar.register('control', method, runtime.control);
    }
    const lifecycle: PluginLifecycleContribution = {
      openUser(context) {
        const id = context.scope.assertActive().id;
        const remove = context.scope.onInvalidate(() => runtime.closeUser(id));
        return {
          close() {
            remove();
            runtime.closeUser(id);
          },
        };
      },
    };
    registrar.register('lifecycle', 'browser-operation-scope', lifecycle);
  },
};
export default plugin;
