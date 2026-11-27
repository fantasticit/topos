import type {
  PluginLifecycleContribution,
  PluginRegistrar,
  ToposPluginModule,
} from '@topos/plugin-node-api';
import { BROWSER_METHODS, createBrowserControl } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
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
