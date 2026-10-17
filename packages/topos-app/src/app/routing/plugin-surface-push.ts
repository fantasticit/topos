import type { SurfaceAppearancePush, SurfaceInstancesPush } from '@topos/plugin-contract';

export function appearancePushTo(port: MessagePort): () => void {
  return () => {
    const push: SurfaceAppearancePush = { kind: 'topos.surface.appearance' };
    port.postMessage(push);
  };
}

export function instancesPushTo(
  port: MessagePort,
): (value: SurfaceInstancesPush['instances']) => void {
  return (instances) => {
    port.postMessage({ kind: 'topos.surface.instances', instances } satisfies SurfaceInstancesPush);
  };
}

export function pushCurrentInstances(
  instances: SurfaceInstancesPush['instances'] | undefined,
  push: (value: SurfaceInstancesPush['instances']) => void,
): void {
  if (instances !== undefined) {
    push(instances);
  }
}
