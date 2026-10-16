import type { SkillSource } from './ports.js';

/**
 * 按停用集过滤的技能来源——与 `overlay.ts` 同形的纯装饰。
 *
 * 停用名在 `list` 里消失，`load` 与 `dirOf` 返回 `null`，三者来自同一份集合，不会出现
 * 「清单里有、取不到」或反过来的分裂。只认裸名：含 `/` 的命名空间技能（专家包自带）不受影响。
 */
export function enabledSkillSource(inner: SkillSource, disabled: ReadonlySet<string>): SkillSource {
  if (disabled.size === 0) {
    return inner;
  }
  const off = (name: string): boolean => disabled.has(name);
  const dirOf = inner.dirOf?.bind(inner);
  return Object.freeze({
    async load(name: string): Promise<string | null> {
      return off(name) ? null : inner.load(name);
    },
    async list(): Promise<readonly string[]> {
      return (await inner.list()).filter((name) => !off(name));
    },
    ...(dirOf === undefined
      ? {}
      : {
          async dirOf(name: string): Promise<string | null> {
            return off(name) ? null : dirOf(name);
          },
        }),
  });
}
