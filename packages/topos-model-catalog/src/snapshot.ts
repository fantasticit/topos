import { readFileSync } from 'node:fs';

import type { CatalogSnapshot } from './types.js';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 不逐条校验记录：解析器对缺字段是容忍的，这里只拦「根本不是一份快照」。 */
export function parseSnapshot(raw: unknown): CatalogSnapshot {
  if (
    !isRecord(raw) ||
    raw.schema !== 1 ||
    typeof raw.version !== 'string' ||
    !isRecord(raw.providers) ||
    !isRecord(raw.shared) ||
    Object.keys(raw.providers).length === 0 ||
    !Object.values(raw.providers).every(
      (provider) => isRecord(provider) && isRecord(provider.models),
    )
  ) {
    throw new TypeError('模型资料结构不正确。');
  }
  return raw as unknown as CatalogSnapshot;
}

let builtin: CatalogSnapshot | undefined;

/**
 * 随包快照，首次用到才读盘。
 *
 * 放在 `assets/` 而不是打进代码：sidecar 铺包只认 `dist` 与 `assets`，
 * 而这份数据一兆多，不该跟着 `import` 进每一条启动路径。`src/` 与 `dist/` 同深一层，
 * 所以源码跑测试与产物跑生产指向同一份。
 */
export function builtinSnapshot(): CatalogSnapshot {
  builtin ??= parseSnapshot(
    JSON.parse(readFileSync(new URL('../assets/snapshot.json', import.meta.url), 'utf8')),
  );
  return builtin;
}
