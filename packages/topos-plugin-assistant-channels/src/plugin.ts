import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import {
  ASSISTANT_CONNECTOR_SLOT,
  ASSISTANT_SESSION_PROJECTION,
  assistantChannelSessionProjection,
} from './session-projection.js';
import {
  ASSISTANT_SESSION_POLICY,
  assistantSessionPolicyContribution,
} from './assistant-policy.js';
import { ASSISTANT_CONTROL_METHODS, assistantControl } from './assistant-control.js';

export { ASSISTANT_CONNECTOR_SLOT } from './session-projection.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'provided-slot',
      ASSISTANT_CONNECTOR_SLOT,
      Object.freeze({ cardinality: 'many', scope: 'process' }),
    );
    registrar.register(
      'session-projection',
      ASSISTANT_SESSION_PROJECTION,
      assistantChannelSessionProjection,
    );
    registrar.register(
      'session-policy',
      ASSISTANT_SESSION_POLICY,
      assistantSessionPolicyContribution,
    );
    for (const method of ASSISTANT_CONTROL_METHODS) {
      registrar.register('control', method, assistantControl);
    }
  },
});

export default plugin;
