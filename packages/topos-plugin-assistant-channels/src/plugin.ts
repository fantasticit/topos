import {
  catalogContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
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
import {
  ASSISTANT_CHANNEL_BACKGROUND_SERVICE,
  ASSISTANT_CHANNEL_RUN,
  ASSISTANT_CHANNEL_TOOL,
  createAssistantChannelRuntimeContributions,
} from './channel-runtime.js';
import { DELIVERY_CONTROL_METHODS, deliveryControl } from './delivery-control.js';
import { SUMMARY_CONTROL_METHODS } from './summary-control.js';
import { CONNECTOR_CONTROL_METHODS } from './connector-control.js';
import { CREDENTIAL_CONTROL_METHODS, credentialControl } from './credential-control.js';
import { ASSISTANT_CHANNEL_OVERLAY_SURFACE, ASSISTANT_CHANNEL_CONFIG_SURFACE } from './browser.js';

export { ASSISTANT_CONNECTOR_SLOT } from './session-projection.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const runtime = createAssistantChannelRuntimeContributions();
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
    for (const method of [...CONNECTOR_CONTROL_METHODS, ...SUMMARY_CONTROL_METHODS]) {
      registrar.register('control', method, runtime.control);
    }
    for (const method of CREDENTIAL_CONTROL_METHODS) {
      registrar.register('control', method, credentialControl);
    }
    for (const method of DELIVERY_CONTROL_METHODS) {
      registrar.register('control', method, deliveryControl);
    }
    registrar.register(
      'background-service',
      ASSISTANT_CHANNEL_BACKGROUND_SERVICE,
      runtime.background,
    );
    registrar.register('run', ASSISTANT_CHANNEL_RUN, runtime.run);
    registrar.register('tool', ASSISTANT_CHANNEL_TOOL, runtime.tool);
    registrar.register(
      'catalog',
      'connectors',
      catalogContribution({
        read: (context) => runtime.control.handle(context, 'connector.list', {}),
      }),
    );
    registrar.register(
      'surface',
      ASSISTANT_CHANNEL_CONFIG_SURFACE.id,
      Object.freeze({
        definition: ASSISTANT_CHANNEL_CONFIG_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountAssistantChannelSurface',
      }),
    );
    registrar.register(
      'surface',
      ASSISTANT_CHANNEL_OVERLAY_SURFACE.id,
      Object.freeze({
        definition: ASSISTANT_CHANNEL_OVERLAY_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountAssistantChannelOverlay',
      }),
    );
  },
});

export default plugin;
