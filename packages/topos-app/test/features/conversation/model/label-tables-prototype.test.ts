/**
 * **措辞表的键全部来自不可信输入，因此一个都不许沿原型链查。**
 *
 * `process-names.ts` 里那三张表都是对象字面量，于是它们带着 `Object.prototype`。
 * 三处查表的键各有各的来源，没有一处是本端产出的：
 *
 *  - 工具名由模型 / 外部工具提供方给（`toolLabelOf`）；
 *  - `assignee` 在协议里是**不透明字符串**（`assigneeLabelOf`）；
 *  - `WorkBlockedView.kind` 同样是不透明分类，且 `transcript-work.ts` 对它**零校验**
 *    （`typeof === 'string'` 就收）。
 *
 * 于是 `kind: "toString"` 查表拿到的是一个**函数**，而 `?? 兜底` 不触发（函数不是
 * `undefined`），屏幕上出现 `function toString() { [native code] }`。这不是理论：
 * 受阻那一栏这一轮多了第二个消费者（团队活动面板的成员卡），一个原本只在清单卡上的洞
 * 被铺到了两处。一期刚给黑板游标做过同一类加固，理由逐字相同。
 *
 * **断言不落在文案上**：比的是"原型链上的键与一个纯粹陌生的键得到同一个答案"，
 * 措辞怎么改这一组都不该红（`topos/no-presentation-assertion`）。
 */
import { describe, expect, it } from 'vitest';

import { assigneeLabelOf, blockedReasonLabelOf, toolLabelOf } from '@/shared/lib/process-names.js';

/** `Object.prototype` 上拿得到东西的那几个键。`__proto__` 是 getter，同样不该命中。 */
const PROTOTYPE_KEYS = [
  'toString',
  'valueOf',
  'constructor',
  'hasOwnProperty',
  '__proto__',
] as const;

/** 一个谁的原型上都没有的键：它给出的就是"认不出"那一档该有的答案。 */
const STRANGER = 'zoink-not-a-real-key';

describe('措辞表不沿原型链查', () => {
  it('受阻分类：原型链上的键与陌生键给同一个答案', () => {
    const stranger = blockedReasonLabelOf(STRANGER);
    expect(typeof stranger).toBe('string');
    for (const key of PROTOTYPE_KEYS) {
      expect(blockedReasonLabelOf(key), key).toBe(stranger);
    }
  });

  /**
   * 这两张表的兜底是**原样返回那个键**，所以"认不出"的答案就是键本身。
   * 少了这一条，`toolLabelOf('toString')` 返回的是一个函数——而返回类型写着 `string`，
   * 编译器一个字都不会说。
   */
  it('工具名与执行者：原型链上的键原样返回，不是一个函数', () => {
    for (const key of PROTOTYPE_KEYS) {
      expect(toolLabelOf(key), key).toBe(key);
      expect(assigneeLabelOf(key), key).toBe(key);
    }
  });

  /** 钉住这一组真的在测东西：正常的键仍然查得到，且不等于键本身。 */
  it('正常的键照查不误', () => {
    expect(toolLabelOf('Read')).not.toBe('Read');
    expect(assigneeLabelOf('job')).not.toBe('job');
    expect(blockedReasonLabelOf('awaiting-user')).not.toBe(blockedReasonLabelOf(STRANGER));
  });
});
