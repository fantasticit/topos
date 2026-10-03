import type { SurfaceInputRequestAction, SurfacePlatformRequest } from '@topos/plugin-contract';

import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

export interface InputRequestPlatformPort {
  readonly pendingId: string;
  readonly request: unknown;
  answer(action: SurfaceInputRequestAction): void | Promise<void>;
}

export type InputRequestSurfaceRequest = Extract<
  SurfacePlatformRequest,
  { readonly capability: `input-request.${string}` }
>;

export function performInputRequest(
  surface: PluginCatalogSurface,
  port: InputRequestPlatformPort | undefined,
  request: InputRequestSurfaceRequest,
): Promise<unknown> {
  if (surface.slot !== 'input-request' || port === undefined) {
    return Promise.reject(new Error('当前输入请求不可用。'));
  }
  if (request.capability === 'input-request.current') {
    return Promise.resolve({ pendingId: port.pendingId, request: port.request });
  }
  return Promise.resolve(port.answer(request.input.action)).then(() => ({ accepted: true }));
}
