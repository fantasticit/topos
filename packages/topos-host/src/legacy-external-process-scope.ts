import type { DuplexProcess, ProcessLaunch, ProcessSupervisor } from '@topos/plugin-node-api';

export interface LegacyExternalProcessScope {
  readonly access: {
    launch(options: ProcessLaunch): Promise<DuplexProcess>;
  };
  close(): Promise<void>;
}

/**
 * External user task runtime 的迁移期隔离层。
 *
 * 新的插件后台服务不得调用这里；它们只取得声明式 PluginProcessAccess。此层不新增进程入口，
 * 只保留原有任务运行路径的 owner 回收语义，直到 run-scoped process capability 接管动态工作区 cwd。
 */
export function createLegacyExternalProcessScope(
  supervisor: ProcessSupervisor,
): LegacyExternalProcessScope {
  const active = new Set<DuplexProcess>();
  const launching = new Set<Promise<void>>();
  let closed = false;
  let closing: Promise<void> | undefined;

  const launch = async (options: ProcessLaunch): Promise<DuplexProcess> => {
    if (closed) {
      throw new Error('外部任务进程作用域已关闭。');
    }
    let child: DuplexProcess | undefined;
    const pending = supervisor.launch(options).then(async (launched) => {
      let stopping: Promise<void> | undefined;
      const scoped: DuplexProcess = {
        exited: launched.exited,
        write: (data) => launched.write(data),
        end: () => launched.end(),
        stop() {
          stopping ??= Promise.resolve().then(() => launched.stop());
          return stopping;
        },
      };
      child = scoped;
      if (closed) {
        await scoped.stop();
        return;
      }
      active.add(scoped);
      void scoped.exited.finally(() => active.delete(scoped));
    });
    launching.add(pending);
    try {
      await pending;
    } finally {
      launching.delete(pending);
    }
    if (child === undefined || closed) {
      throw new Error('外部任务进程作用域已关闭。');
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
