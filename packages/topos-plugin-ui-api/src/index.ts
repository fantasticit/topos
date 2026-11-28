export const PLUGIN_SURFACE_PROTOCOL = Object.freeze({ major: 1, minor: 7 });

export type {
  PluginSurfaceDeclaration,
  PluginSurfaceLayout,
  PluginSurfaceLifecycle,
  PluginSurfaceSlot,
  PluginSurfaceVisibility,
  SurfaceReport,
} from '@topos/plugin-contract';

export interface PluginSurfaceHandshake {
  readonly kind: 'topos.surface.connect';
  readonly protocol: Readonly<{ major: number; minor: number }>;
  readonly nonce: string;
  readonly surfaceId: string;
  readonly generation: number;
}

export interface PluginSurfaceRequest {
  readonly kind: 'topos.surface.request';
  readonly requestId: string;
  readonly capability: string;
  readonly input: unknown;
}

export interface PluginSurfaceResponse {
  readonly kind: 'topos.surface.response';
  readonly requestId: string;
  readonly outcome:
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly code: string; readonly message: string };
}

export {
  connectPluginSurface,
  type PluginSurfaceClient,
  type PluginSurfaceTopicMessage,
  type PluginSurfaceEnvironment,
  type PluginSurfaceConnectionOptions,
} from './client.js';

export { randomSurfaceId } from './random-id.js';

export { surfaceRootOptions } from './surface-root.js';

export {
  SurfaceLifecycleRegistry,
  connectWindowLifecycle,
  type SurfaceCheckpoint,
  type SurfaceLifecycleParticipant,
  type LifecycleControlPort,
  type WindowLifecycleIdentity,
} from './surface-lifecycle.js';
export type { DockIconState } from '@topos/plugin-contract';
