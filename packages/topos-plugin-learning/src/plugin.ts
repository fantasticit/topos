import {
  runContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { createLearningControl, LEARNING_METHODS, LEARNING_MODEL_SLOT } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    const control = createLearningControl();
    for (const method of LEARNING_METHODS) {
      registrar.register('control', method, control);
    }
    registrar.register(
      'run',
      'learning-generator',
      runContribution({ auxiliaryModelSlots: [LEARNING_MODEL_SLOT], materialize: () => ({}) }),
    );
  },
};
export default plugin;
