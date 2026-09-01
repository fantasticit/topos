/**
 * **成员名是身份，不是参数**（`topos-team-orchestration` D1）。
 *
 * `ExtensionAssignee` 从此有两栏各说一件事：`ref` 是这一支执行者的**实例身份**
 * （它上线），`params` 是执行体自己认识的参数（它不上线）。协议那条
 * 「执行者的参数不上线」的裁决因此一个字都不用改。
 *
 * 冗余是**有意的**：`params.member` 保留不删，因为 `memberParamsOf` 是编排权判定的
 * 支点（`authority.ts`），它逐字段校验类型而不是 `as`——那条纪律不该为省一个字段而
 * 放弃。代价是同一份身份写在两处，而这份用例就是那两处的锁：**哪天有人只改一处，
 * 这条红**。
 */
import { describe, expect, it } from 'vitest';

import { MEMBER_ASSIGNEE_KIND, memberAssignee, memberParamsOf } from '@/types';

/** 几个刻意不同形态的成员名：中文、英文、带连字符、带空格。 */
const NAMES = ['审阅', 'researcher', 'data-analyst', '排障 工程师'] as const;

describe('成员执行者的身份与参数在类型上分开', () => {
  it('`ref` 与 `params.member` 恒等——两处冗余是有意的，这条是它们的锁', () => {
    for (const name of NAMES) {
      const assignee = memberAssignee(name);
      /*
       * **比的是两个读取口，不是比 `ref` 与字面量**：后者只钉住其中一处，
       * 另一处退化时照样全绿——而"两处漂移"正是这条用例唯一要挡的事。
       *
       * 两边**不再各带一个 `name`**。那样写看着像"顺带钉住了取值"，实际上第一个
       * 元素是 `name` 对 `name` 的恒真项，一个字都不判——留着它只会让下一个人以为
       * 这条比它实际上更强。判据「只改一处必须红」本来就由下面这一句独自成立。
       */
      expect(assignee.ref).toEqual(memberParamsOf(assignee));
    }
  });

  it('身份挂在信封上，`extKind` 一栏一个字不变', () => {
    const assignee = memberAssignee('审阅');

    expect([assignee.kind, assignee.extKind]).toEqual(['extension', MEMBER_ASSIGNEE_KIND]);
  });

  it('别人家的信封没有 `ref`——身份是各支执行者自己声明的，不是所有信封都有', () => {
    expect(
      memberParamsOf({ kind: 'extension', extKind: 'topos.other', params: { member: '审阅' } }),
    ).toBeUndefined();
  });
});
