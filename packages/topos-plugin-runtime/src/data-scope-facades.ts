import type { PluginDataScopeHandle, PluginDataScopeKind } from '@topos/plugin-node-api';

import type {
  OpenScopeOptions,
  PluginOpenedDataScope,
  PluginRunScope,
  PluginSessionScope,
  PluginUserScope,
  PluginWorkspaceScope,
} from './data-scopes.js';

interface ScopeFacadeSource extends PluginOpenedDataScope {
  openChild(kind: PluginDataScopeKind, options: OpenScopeOptions): Promise<ScopeFacadeSource>;
}

function common(scope: ScopeFacadeSource) {
  return {
    scopeOf: (id: string): PluginDataScopeHandle => scope.scopeOf(id),
    readyScopeOf: (id: string): Promise<PluginDataScopeHandle> => scope.readyScopeOf(id),
    quiesce: () => scope.quiesce(),
    close: () => scope.close(),
  };
}

export function userScope(scope: ScopeFacadeSource): PluginUserScope {
  return Object.freeze({
    ...common(scope),
    get extensionSlots() {
      return scope.extensionSlots;
    },
    openWorkspace: async (options: OpenScopeOptions) =>
      workspaceScope(await scope.openChild('workspace', options)),
  });
}

function workspaceScope(scope: ScopeFacadeSource): PluginWorkspaceScope {
  return Object.freeze({
    ...common(scope),
    get extensionSlots() {
      return scope.extensionSlots;
    },
    openSession: async (options: OpenScopeOptions) =>
      sessionScope(await scope.openChild('session', options)),
  });
}

function sessionScope(scope: ScopeFacadeSource): PluginSessionScope {
  return Object.freeze({
    ...common(scope),
    get extensionSlots() {
      return scope.extensionSlots;
    },
    openRun: async (options: OpenScopeOptions) => runScope(await scope.openChild('run', options)),
  });
}

function runScope(scope: ScopeFacadeSource): PluginRunScope {
  return Object.freeze({
    ...common(scope),
    get extensionSlots() {
      return scope.extensionSlots;
    },
  });
}
