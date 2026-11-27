import {
  runContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { workshopControl, WORKSHOP_METHODS, WORKSHOP_MODEL_SLOT } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    for (const method of WORKSHOP_METHODS) {
      registrar.register('control', method, workshopControl);
    }
    registrar.register(
      'run',
      'document-generator',
      runContribution({ auxiliaryModelSlots: [WORKSHOP_MODEL_SLOT], materialize: () => ({}) }),
    );
  },
};
export default plugin;
