import { primaryCompanionId } from './default-companion.js';
import {
  createBackgroundLifecycle,
  sessionProjectionContribution,
  type PluginControlContribution,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { createCompanionControl, COMPANION_CONTROL_METHODS } from './control.js';
import { companionSummonProvider } from './summon-provider.js';
import { companionBackground } from './background.js';
import { companionRunGuard } from './run-guard.js';
import { identityOf } from './session-identity.js';
import { companionStore } from './store.js';

const plugin: ToposPluginModule = {
  activate(registrar) {
    const control = createCompanionControl();
    const lifecycle = createBackgroundLifecycle();
    const trackedControl: PluginControlContribution = {
      ...control,
      handle: (context, method, params) =>
        lifecycle.run(() => control.handle(context, method, params)),
    };
    registrar.register('surface', 'companions-home', {
      definition: {
        id: 'companions-home',
        capabilityId: 'companions',
        title: '伙伴',
        icon: 'users-three',
        slot: 'route',
        layout: 'page',
        headingOwner: 'surface',
        sidebarSection: { method: 'companions.sidebar', order: 50 },
      },
      entry: 'dist/surface-app/embedded.js',
      export: 'mountPluginSurface',
    });
    for (const method of COMPANION_CONTROL_METHODS) {
      registrar.register('control', method, trackedControl);
    }
    registrar.register('run', 'companions.isolation', companionRunGuard);
    registrar.register('summon-provider', 'companions.snapshots', companionSummonProvider);
    registrar.register(
      'background-service',
      'companions.runtime',
      companionBackground(control, lifecycle),
    );
    registrar.register(
      'session-projection',
      'companions.sessions',
      sessionProjectionContribution({
        async project({ runtime, userId, session }) {
          const state = await companionStore(runtime.docs, userId, session.workspaceId).read();
          const link = state.links.find((one) => one.sessionId === session.sessionId);
          const companion = state.companions.find((one) => one.id === link?.companionId);
          if (companion === undefined) {
            return undefined;
          }
          return {
            title: companion.id === primaryCompanionId(state) ? '梅莉' : companion.name,
            identity: identityOf({
              ...companion,
              productIdentity: companion.id === primaryCompanionId(state),
            }),
            hidden: true,
            reusable: false,
            pinned: false,
            notifyNeedsInput: true,
          };
        },
      }),
    );
  },
};
export default plugin;
