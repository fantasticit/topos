import { connectWindowLifecycle, type WindowLifecycleIdentity } from '@topos/plugin-ui-api';
import type { HostBridge } from '../host/contracts/host-bridge.js';
import type { WindowEditState } from '@/shared/ui/window-edit-state.js';

export interface WindowIdentityPort {
  read(): Promise<WindowLifecycleIdentity | undefined>;
  remember(identity: WindowLifecycleIdentity): Promise<void>;
}
/** 同一控制连接串行登记/发布/确认；恢复时不复用旧检查点。 */
export async function attachWindowLifecycle(
  bridge: HostBridge,
  kind: 'main' | 'task' | 'status' | 'content',
  edits: WindowEditState,
  identities: WindowIdentityPort,
  onError: (error: unknown) => void,
  onRecovered?: () => void,
) {
  let active = true;
  let connection: Awaited<ReturnType<typeof connectWindowLifecycle>> | undefined;
  let lastRevision = -1;
  let tail = Promise.resolve();
  let pending = false;
  const run = async () => {
    if (!active || !connection) {
      return;
    }
    const revision = edits.read().revision;
    if (revision !== lastRevision) {
      await connection.publish();
      lastRevision = revision;
    }
    await connection.synchronize();
    if (active) {
      onRecovered?.();
    }
  };
  const refresh = () => {
    if (pending || !active) {
      return tail;
    }
    pending = true;
    tail = tail
      .then(async () => {
        pending = false;
        await run();
      })
      .catch(onError);
    return tail;
  };
  const unsubscribe = bridge.subscribe((event) => {
    if (event.type === 'desktop') {
      void refresh();
    }
  });
  const unwatch = edits.subscribe(() => {
    void refresh();
  });
  try {
    const snapshot = (await bridge.call('desktop.lifecycle.inspect')) as { epoch: string };
    const old = await identities.read();
    connection = await connectWindowLifecycle(
      bridge,
      kind,
      old?.hostEpoch === snapshot.epoch ? old : undefined,
    );
    connection.surfaces.register('window-editing', edits);
    await identities.remember(connection.identity).catch(onError);
    await refresh();
  } catch (error) {
    unsubscribe();
    unwatch();
    throw error;
  }
  return {
    refresh,
    identity: connection.identity,
    stop() {
      active = false;
      unsubscribe();
      unwatch();
      // 连接切换不注销草稿；恢复凭据交给 reconnect。冻结失败也应恢复输入。
      connection?.detach();
    },
  };
}
