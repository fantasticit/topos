/**
 * 四件工具的参数形状——**新建与修改的字段说明不是同一份**。
 *
 * ## 为什么要分
 *
 * 从前两份 schema 共用一张可选格表（`OPTIONAL_FIELDS`），而那张表的每条说明都写着
 * "不给按 X 算"。那句话只在新建时成立：修改一条已有任务时，没给的那一格**保持原样**
 * （`input.ts` 的 `taskFromToolInput`：`raw === undefined → previous[key]`），不是退回
 * 缺省。于是模型在修改时读到「不给按停用算」，会以为只改一个 `prompt` 就把任务关掉了，
 * 然后多传一个 `enabled: true`——没错，但它是照着一句假话在补救。
 *
 * 判据落在**词表**上而不是逐字比：说明怎么润色都不该让这条红，而只要修改侧的任何一格
 * 又说出"不给按"这种新建侧的缺省语，就必须红。
 */
import { describe, expect, it } from 'vitest';

import { AUTOMATION_CREATE_SCHEMA, AUTOMATION_UPDATE_SCHEMA } from '@/node/tools/schema.js';

/** "不给就取某个缺省"的几种说法。新建侧可以说，修改侧一句都不许说。 */
const DEFAULTING_PHRASES = ['不给按', '不给即', '不给用', '不给就', '不显式给就'] as const;

/** 一格 schema 里**所有层级**的 `description` 文本。 */
function descriptionsOf(schema: unknown, trail: string): readonly { path: string; text: string }[] {
  if (typeof schema !== 'object' || schema === null) {
    return [];
  }
  if (Array.isArray(schema)) {
    return schema.flatMap((one, index) => descriptionsOf(one, `${trail}[${index}]`));
  }
  const record = schema as Record<string, unknown>;
  const own =
    typeof record.description === 'string' ? [{ path: trail, text: record.description }] : [];
  const nested = Object.entries(record)
    .filter(([key]) => key !== 'description')
    .flatMap(([key, value]) => descriptionsOf(value, `${trail}.${key}`));
  return [...own, ...nested];
}

describe('automation_update 的字段说明不带新建侧的缺省语', () => {
  it('修改侧任何一格的说明都不说"不给按 X 算"', () => {
    const offending = descriptionsOf(AUTOMATION_UPDATE_SCHEMA.properties, 'update')
      .filter((one) => DEFAULTING_PHRASES.some((phrase) => one.text.includes(phrase)))
      .map((one) => one.path);

    expect(offending).toEqual([]);
  });

  /**
   * **反向守卫**：新建侧的缺省必须有人说出来——`enabled` 不给就是停用，这件事只在
   * 这一格的说明里对模型可见。少了它，上面那条"修改侧不说"会退化成"两侧都不说"，
   * 而那是把一条真话一起删掉了。
   */
  it('新建侧 enabled 那一格仍说得出"不给即停用"', () => {
    const enabled = AUTOMATION_CREATE_SCHEMA.properties.enabled as { description?: string };

    expect(enabled.description).toMatch(/停用/);
    expect(DEFAULTING_PHRASES.some((phrase) => enabled.description?.includes(phrase))).toBe(true);
  });

  /** 两侧的可选格是同一组键：拆成两张表之后，少写一格两边都不会报错。 */
  it('两侧的字段键一致，只差 taskId 的说明不同', () => {
    const keysOf = (schema: { properties: Readonly<Record<string, unknown>> }): string[] =>
      Object.keys(schema.properties).sort();

    expect(keysOf(AUTOMATION_UPDATE_SCHEMA)).toEqual(keysOf(AUTOMATION_CREATE_SCHEMA));
  });
});

describe('触发那一格对 cron 的说法', () => {
  /** 一句"不接受"就够了；理由留在注释里（design §一 原则 2）。 */
  it('trigger 的说明提到 cron，但不带辩护的理由', () => {
    const trigger = AUTOMATION_CREATE_SCHEMA.properties.trigger as { description?: string };

    expect(trigger.description).toMatch(/cron/);
    expect(trigger.description).not.toMatch(/方言|互不兼容|夏令时|锚点/);
  });
});
