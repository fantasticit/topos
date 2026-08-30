import type { UiActivation, UiDisposer } from './types.js';
import type { UiServices, UiServicesFactory } from './services.js';
import type { PluginPresentationManifest } from './presentation-types.js';

export interface UiModule {
  /** 独立分发入口的同包样式资源；由宿主装载并随模块释放。 */
  readonly styles?: readonly string[] | undefined;
  readonly configurationNamespaces?: readonly string[] | undefined;
  readonly owner: string;
  readonly activateUi: UiActivation;
  readonly presentation?: PluginPresentationManifest | undefined;
  /** 非视觉连接生命周期；不以打开某个页面作为后台同步的前提。 */
  readonly connect?:
    ((services: UiServices) => void | UiDisposer | Promise<void | UiDisposer>) | undefined;
}

export function connectUiModules(
  modules: readonly UiModule[],
  services: UiServicesFactory,
  onError: (owner: string, error: unknown) => void,
): UiDisposer {
  let closed = false;
  const cleanups: Array<{ owner: string; dispose: UiDisposer }> = [];
  const safelyDispose = (owner: string, dispose: UiDisposer): void => {
    try {
      dispose();
    } catch (error) {
      onError(owner, error);
    }
  };
  for (const module of modules) {
    if (module.connect === undefined) {
      continue;
    }
    try {
      const outcome = module.connect(services(module.owner));
      void Promise.resolve(outcome).then(
        (dispose) => {
          if (typeof dispose !== 'function') {
            return;
          }
          if (closed) {
            safelyDispose(module.owner, dispose);
          } else {
            cleanups.push({ owner: module.owner, dispose });
          }
        },
        (error: unknown) => onError(module.owner, error),
      );
    } catch (error) {
      onError(module.owner, error);
    }
  }
  return () => {
    if (closed) {
      return;
    }
    closed = true;
    for (const { owner, dispose } of cleanups.splice(0).reverse()) {
      safelyDispose(owner, dispose);
    }
  };
}
