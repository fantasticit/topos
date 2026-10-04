import type { SkillSource } from './ports.js';

/** 技能来源覆盖：正文与脚本目录必须始终来自同一个胜者。 */
export function overlaySkillSource(primary: SkillSource, fallback: SkillSource): SkillSource {
  return Object.freeze({
    async load(name: string): Promise<string | null> {
      return (await primary.load(name)) ?? (await fallback.load(name));
    },
    async list(): Promise<readonly string[]> {
      const [own, inherited] = await Promise.all([primary.list(), fallback.list()]);
      return Object.freeze([...new Set([...own, ...inherited])]);
    },
    async dirOf(name: string): Promise<string | null> {
      const own = (await primary.dirOf?.(name)) ?? null;
      if (own !== null) {
        return own;
      }
      // 上层有正文却没有目录时，不得借用下层同名资产的脚本目录。
      return (await primary.load(name)) === null ? ((await fallback.dirOf?.(name)) ?? null) : null;
    },
  });
}
