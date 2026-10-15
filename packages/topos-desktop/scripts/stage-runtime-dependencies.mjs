/**
 * 桌面构建的兼容入口。算法只在 `@topos/plugin-runtime` 保留一份；延迟加载保证
 * `prepare-bundle` 能先读取构建清单，再构建 runtime，最后才进入依赖铺设。
 */
export async function stageExternalRuntimeDependencies(options) {
  const { stageRuntimeDependencies } =
    await import('../../topos-plugin-runtime/dist/runtime-dependencies.js');
  return stageRuntimeDependencies(options);
}
