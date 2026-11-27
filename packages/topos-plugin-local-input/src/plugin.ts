import { SURFACES } from './browser.js';
import type { ToposPluginModule, PluginLifecycleContribution } from '@topos/plugin-node-api';
import { createLocalInputControl, LOCAL_INPUT_METHODS } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar) {
    registrar.register('surface', SURFACES[0].id, {
      definition: SURFACES[0],
      entry: 'dist/surface-app/embedded.js',
      export: 'mountLocalInputSettings',
    });
    registrar.register('surface', SURFACES[1].id, {
      definition: SURFACES[1],
      entry: 'dist/surface-app/embedded.js',
      export: 'mountCaptureWorkspace',
    });

    const runtime = createLocalInputControl();
    for (const method of LOCAL_INPUT_METHODS) {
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
    registrar.register('lifecycle', 'local-input-scope', lifecycle);
  },
};
export default plugin;
