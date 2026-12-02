import type {
  DuplexProcess,
  PluginProcessAccess,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';

export interface PluginProcessScope {
  readonly access: PluginProcessAccess;
  close(): Promise<void>;
}

/** 把组合根共享的监督器切成可独立回收、且不能反向关闭全局监督器的插件作用域。 */
export function createPluginProcessScope(access: PluginProcessAccess): PluginProcessScope {
  const active = new Set<DuplexProcess>();
  const launching = new Set<Promise<void>>();
  let closed = false;
  let closing: Promise<void> | undefined;

  const launch = async (options: PluginProcessLaunch): Promise<DuplexProcess> => {
    if (closed) {
      throw new Error('插件进程作用域已关闭。');
    }
    let child: DuplexProcess | undefined;
    const pending = access.launch(options).then(async (launched) => {
      let stopping: Promise<void> | undefined;
      const scopedChild: DuplexProcess = {
        exited: launched.exited,
        write: (data) => launched.write(data),
        end: () => launched.end(),
        ...(launched.resize === undefined
          ? {}
          : { resize: (columns: number, rows: number) => launched.resize!(columns, rows) }),
        ...(launched.interrupt === undefined ? {} : { interrupt: () => launched.interrupt!() }),
        stop() {
          stopping ??= Promise.resolve().then(() => launched.stop());
          return stopping;
        },
      };
      child = scopedChild;
      if (closed) {
        await scopedChild.stop();
        return;
      }
      active.add(scopedChild);
      void scopedChild.exited.finally(() => active.delete(scopedChild));
    });
    launching.add(pending);
    try {
      await pending;
    } finally {
      launching.delete(pending);
    }
    if (child === undefined || closed) {
      throw new Error('插件进程作用域已关闭。');
    }
    return child;
  };

  const closeAll = async (): Promise<void> => {
    closed = true;
    await Promise.allSettled([...launching]);
    await Promise.allSettled([...active].map((child) => child.stop()));
    active.clear();
  };

  return Object.freeze({
    access: Object.freeze({ launch }),
    close(): Promise<void> {
      closing ??= closeAll();
      return closing;
    },
  });
}
