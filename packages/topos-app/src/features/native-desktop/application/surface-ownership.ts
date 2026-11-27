import type { NativeCall } from '../model/native-port.js';

export const MONITOR_SURFACE = 'native-resource-monitor';
export interface SurfaceLease {
  surfaceRef: string;
  windowId: string;
  generation: string;
  moving?: string;
}
export interface SurfaceWindowPort {
  identity(): Promise<{ windowId: string } | null>;
  create(surfaceRef: string): Promise<string>;
  target(label: string): Promise<string>;
  discard?(label: string): Promise<void>;
}
export async function readySurfaceWindow(call: NativeCall, port: SurfaceWindowPort) {
  const identity = await port.identity();
  if (!identity) {
    throw new Error('窗口尚未完成连接，请稍后重试。');
  }
  const privacy = (await call('desktop.privacy.read')) as { generation: number; phase: string };
  await call('desktop.windows.ready', {
    windowId: identity.windowId,
    privacyGeneration: privacy.generation,
    covered: privacy.phase === 'covered',
    themeReady: true,
  });
  return identity.windowId;
}
export async function moveSurface(
  call: NativeCall,
  port: SurfaceWindowPort,
  lease: SurfaceLease,
  targetId?: string,
) {
  const sourceWindowId = await readySurfaceWindow(call, port);
  if (lease.windowId !== sourceWindowId || lease.moving) {
    throw new Error('内容位置已变化，请重新确认。');
  }
  await call('desktop.surfaces.pending', { windowId: sourceWindowId });
  let created: string | undefined;
  try {
    if (targetId === undefined) {
      created = await port.create(lease.surfaceRef);
    }
    const targetWindowId = targetId ?? (await port.target(created!));
    return (await call('desktop.surfaces.transfer', {
      surfaceRef: lease.surfaceRef,
      sourceWindowId,
      targetWindowId,
      generation: lease.generation,
    })) as { token: string };
  } catch (error) {
    if (created && port.discard) {
      await port.discard(created).catch(() => undefined);
    }
    throw error;
  }
}
export async function synchronizeMonitor(
  call: NativeCall,
  port: SurfaceWindowPort,
  detached: boolean,
) {
  const identity = await port.identity();
  if (!identity) {
    throw new Error('窗口尚未完成连接。');
  }
  const initial = (await call('desktop.surfaces.read')) as {
    leases: SurfaceLease[];
    moving: number;
  };
  const known = initial.leases.find((item) => item.surfaceRef === MONITOR_SURFACE);
  // 普通只读观察不要求窗口清空草稿；仅交接/首次登记才进入 ready 闸门。
  if (known && initial.moving === 0) {
    return { id: identity.windowId, lease: known, accepted: false };
  }
  const id = await readySurfaceWindow(call, port);
  const pending = (await call('desktop.surfaces.pending', { windowId: id })) as {
    token: string;
    surfaceRef: string;
  }[];
  let accepted = false;
  for (const item of pending) {
    if (item.surfaceRef === MONITOR_SURFACE) {
      await call('desktop.surfaces.accept', { token: item.token });
      accepted = true;
    }
  }
  const state = (await call('desktop.surfaces.read')) as { leases: SurfaceLease[] };
  let lease = state.leases.find((item) => item.surfaceRef === MONITOR_SURFACE) ?? null;
  if (!lease && !detached) {
    lease = (await call('desktop.surfaces.register', {
      windowId: id,
      surfaceRef: MONITOR_SURFACE,
    })) as SurfaceLease;
  }
  return { id, lease, accepted };
}
