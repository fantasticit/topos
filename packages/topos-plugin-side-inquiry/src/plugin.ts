import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { createInquiryControl, INQUIRY_METHODS } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    const control = createInquiryControl();
    for (const method of INQUIRY_METHODS) {
      registrar.register('control', method, control);
    }
  },
};
export default plugin;
