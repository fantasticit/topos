import { surfaceContributions } from './surface/contributions.js';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { createInquiryControl, INQUIRY_METHODS } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    for (const surface of surfaceContributions) {
      registrar.register('surface', surface.definition.id, surface);
    }
    const control = createInquiryControl();
    for (const method of INQUIRY_METHODS) {
      registrar.register('control', method, control);
    }
  },
};
export default plugin;
