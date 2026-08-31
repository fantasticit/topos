/** 可选的同 realm 公共依赖协议，不导入任何框架实现。 */
export const SHARED_UI_RUNTIME_ABI = 1;
export const SHARED_UI_RUNTIME_SYMBOL = 'topos.ui.shared-runtime.v1';
export const SHARED_UI_SPECIFIERS = [
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
  'antd',
] as const;

export type SharedUiSpecifier = (typeof SHARED_UI_SPECIFIERS)[number];
export interface SharedUiModule {
  readonly version: string;
  readonly exports: Readonly<Record<string, unknown>>;
}
export type SharedUiModules = Partial<Record<SharedUiSpecifier, SharedUiModule>>;
interface SharedRuntime {
  readonly abi: number;
  readonly modules: SharedUiModules;
}

const runtimeKey = Symbol.for(SHARED_UI_RUNTIME_SYMBOL);

function sameModules(left: SharedUiModules, right: SharedUiModules): boolean {
  const names = Object.keys(left) as SharedUiSpecifier[];
  return (
    names.length === Object.keys(right).length &&
    names.every((name) => {
      const one = left[name]!;
      const two = right[name];
      if (two === undefined || one.version !== two.version) {
        return false;
      }
      const exports = Object.keys(one.exports);
      return (
        exports.length === Object.keys(two.exports).length &&
        exports.every((key) => one.exports[key] === two.exports[key])
      );
    })
  );
}

function runtimeOf(target: object): SharedRuntime | undefined {
  return (target as Record<symbol, SharedRuntime | undefined>)[runtimeKey];
}

/** 宿主启动时安装；仅发布公共库导出，不发布宿主状态或组件上下文。 */
export function installSharedUiRuntime(
  modules: SharedUiModules,
  target: object = globalThis,
): () => void {
  for (const [name, module] of Object.entries(modules)) {
    if (!SHARED_UI_SPECIFIERS.includes(name as SharedUiSpecifier)) {
      throw new Error(`共享界面协议不支持依赖 ${name}。`);
    }
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/u.test(module.version)) {
      throw new Error(`共享界面依赖 ${name} 必须声明精确版本。`);
    }
  }
  const existing = runtimeOf(target);
  if (existing !== undefined) {
    if (existing.abi !== SHARED_UI_RUNTIME_ABI || !sameModules(existing.modules, modules)) {
      throw new Error('共享界面依赖已经安装，不能替换正在使用的实现或版本。');
    }
    return () => undefined;
  }
  const snapshot = Object.fromEntries(
    Object.entries(modules).map(([name, module]) => [
      name,
      Object.freeze({
        version: module.version,
        exports: Object.freeze({ ...module.exports }),
      }),
    ]),
  );
  const runtime = Object.freeze({ abi: SHARED_UI_RUNTIME_ABI, modules: Object.freeze(snapshot) });
  Object.defineProperty(target, runtimeKey, { value: runtime, configurable: true });
  return () => {
    if (runtimeOf(target) === runtime) {
      Reflect.deleteProperty(target, runtimeKey);
    }
  };
}

/** 新构建的插件在求值公开导出前校验依赖，不回退到第二套框架。 */
export function requireSharedUiModule(
  specifier: SharedUiSpecifier,
  version: string,
  names: readonly string[],
  abi: number = SHARED_UI_RUNTIME_ABI,
  target: object = globalThis,
): Readonly<Record<string, unknown>> {
  const runtime = runtimeOf(target);
  if (runtime === undefined) {
    throw new Error('宿主尚未提供插件所需的共享界面依赖，请升级并重新启动应用。');
  }
  if (runtime.abi !== abi) {
    throw new Error(`共享界面协议不兼容：插件要求 ${abi}，宿主提供 ${runtime.abi}。`);
  }
  const module = runtime.modules[specifier];
  if (module === undefined) {
    throw new Error(`宿主未提供共享界面依赖 ${specifier}。`);
  }
  if (module.version !== version) {
    throw new Error(
      `共享界面依赖 ${specifier} 版本不兼容：插件要求 ${version}，宿主提供 ${module.version}。`,
    );
  }
  for (const name of names) {
    if (!Object.hasOwn(module.exports, name) || module.exports[name] === undefined) {
      throw new Error(`共享界面依赖 ${specifier} 缺少插件所需的公开导出 ${name}。`);
    }
  }
  return module.exports;
}
