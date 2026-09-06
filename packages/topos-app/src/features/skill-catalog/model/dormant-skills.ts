/** 装着、但技能页上这一刻一条都看不见的那些自带技能。 */
export interface DormantSkills {
  /** 「另有 N 个」里的那个 N。 */
  readonly count: number;
  /** 带命名空间的名字（`<插件id>/<技能名>`）。**谁带来的**就写在前缀里。 */
  readonly names: readonly string[];
}

export const NONE: DormantSkills = Object.freeze({ count: 0, names: Object.freeze([]) });

/** 宿主的应答 → 这一份。**读不出名字就当没有**，不编一个数出来。 */
export function dormantOf(reply: unknown): DormantSkills {
  const names = (reply as { names?: unknown } | null)?.names;
  if (!Array.isArray(names)) {
    return NONE;
  }
  const listed = names.filter((one): one is string => typeof one === 'string' && one !== '');
  return { count: listed.length, names: Object.freeze(listed) };
}
