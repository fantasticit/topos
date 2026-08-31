import type { PluginCapability } from './plugin-contributions.js';

/** 稳定拓扑序；缺失依赖与循环留给启用判定 fail-closed，不依赖发现顺序。 */
export function orderPluginCapabilities<T extends Pick<PluginCapability, 'id' | 'requires'>>(
  capabilities: readonly T[],
): readonly T[] {
  const pending = [...capabilities];
  const sorted: T[] = [];
  while (pending.length > 0) {
    const index = pending.findIndex((block) =>
      block.requires.every((id) => !pending.some((one) => one.id === id)),
    );
    if (index < 0) {
      sorted.push(...pending);
      break;
    }
    sorted.push(...pending.splice(index, 1));
  }
  return Object.freeze(sorted);
}
