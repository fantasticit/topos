import type { ToposPluginManifest } from '@topos/plugin-contract';

/** 已启用插件声明的内部信息汇总：平台拿它拼提示词，不认识任何具体插件。 */
export interface DeclaredInternals {
  /** 数据落点的用途名词，去重、顺序确定。 */
  readonly storagePurposes: readonly string[];
  /** 内部词，去重、顺序确定。 */
  readonly internalTerms: readonly string[];
}

function byPluginId(left: ToposPluginManifest, right: ToposPluginManifest): number {
  // 不用 localeCompare：它随进程区域设置变，顺序一变指纹就变。
  if (left.id === right.id) {
    return 0;
  }
  return left.id < right.id ? -1 : 1;
}

function firstSeen(items: readonly string[]): readonly string[] {
  return Object.freeze([...new Set(items)]);
}

/**
 * 汇总插件在 manifest 里声明的数据落点用途与内部词。纯函数、无 I/O：调用方只传**本轮已启用**的
 * 插件，没传的就不会出现。顺序按插件 id 的码点序，再按声明序；跨插件重复的词只留首个。
 * 同一份启用集合在任何进程里得到同一份结果，提示词指纹因此稳定。
 */
export function aggregateDeclaredInternals(
  manifests: readonly ToposPluginManifest[],
): DeclaredInternals {
  const ordered = [...manifests].sort(byPluginId);
  return Object.freeze({
    storagePurposes: firstSeen(
      ordered.flatMap((manifest) =>
        (manifest.declares.storage ?? []).map(({ purpose }) => purpose),
      ),
    ),
    internalTerms: firstSeen(ordered.flatMap((manifest) => manifest.declares.internalTerms ?? [])),
  });
}
