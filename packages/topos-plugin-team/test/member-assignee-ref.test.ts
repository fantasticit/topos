/**
 * **成员名是身份，不是参数**（`topos-team-orchestration` D1）。
 *
 * `ExtensionAssignee` 从此有两栏各说一件事：`ref` 是这一支执行者的**实例身份 / 并发键**
 * （它上线），`params` 是执行体自己认识的参数（它不上线）。协议那条
 * 「执行者的参数不上线」的裁决因此一个字都不用改。
 *
 * 冗余是**有意的**：`params.member` 保留不删，因为 `memberParamsOf` 是编排权判定的
 * 支点（`authority.ts`），它逐字段校验类型而不是 `as`——那条纪律不该为省一个字段而
 * 放弃。代价是同一份身份写在两处，而这份用例就是那两处的锁：**哪天有人只改一处，
 * 这条红**。
 *
 * ## 三期加的那一层：`ref` **带团队限定**，`params.member` 不带
 *
 * `ref` 在 `@topos/plugin-work` 的闸门里是**并发键**，而那道闸扫的是整份索引——不看层、
 * 不看作用域、不看团队，且索引里有别的会话建的工作区级项。裸成员名做键的下场是
 * 「团队 alpha 的 reviewer 在跑 → 团队 beta 的 reviewer 一项都派不出去」，静默、零通知。
 * 而 `params.member` 必须保持裸名：编排权判的是"这是谁的节点"，那与并发无关。
 */
import { describe, expect, it } from 'vitest';

import { MEMBER_ASSIGNEE_KIND, memberAssignee, memberParamsOf, memberRefOf } from '@/types';

/** 几个刻意不同形态的成员名：中文、英文、带连字符、带空格。 */
const NAMES = ['审阅', 'researcher', 'data-analyst', '排障 工程师'] as const;

const TEAM = 'delivery';

describe('成员执行者的身份与参数在类型上分开', () => {
  it('`ref` 由团队与成员名共同决定，而 `params.member` 是裸成员名', () => {
    for (const name of NAMES) {
      const assignee = memberAssignee(TEAM, name);
      /*
       * **两处各钉一头，且钉的是两个读取口**：`ref` 走 `memberRefOf`（并发键那一份
       * 判据的唯一出处），`params` 走 `memberParamsOf`（编排权那一份）。任何一处退化
       * 都会红，而两者又不再是同一个字符串——那正是这一期要的分工。
       */
      expect(assignee.ref).toBe(memberRefOf(TEAM, name));
      expect(memberParamsOf(assignee)).toBe(name);
    }
  });

  /**
   * **两个团里的同名成员不是同一位。** 这一条是并发键那个 bug 的判据本身：
   * 只比"`ref` 不是空的"是拦不住它的，必须比两个团队下同一个名字的取值**不同**。
   */
  it('同一个成员名在两个团队下得到两把不同的并发键', () => {
    expect(memberAssignee('alpha', 'reviewer').ref).not.toBe(
      memberAssignee('beta', 'reviewer').ref,
    );
    // 而编排权那一格仍然是同一个裸名——它答的是"这是谁的节点"，与并发无关。
    expect(memberParamsOf(memberAssignee('alpha', 'reviewer'))).toBe(
      memberParamsOf(memberAssignee('beta', 'reviewer')),
    );
  });

  it('身份挂在信封上，`extKind` 一栏一个字不变', () => {
    const assignee = memberAssignee(TEAM, '审阅');

    expect([assignee.kind, assignee.extKind]).toEqual(['extension', MEMBER_ASSIGNEE_KIND]);
  });

  it('别人家的信封没有 `ref`——身份是各支执行者自己声明的，不是所有信封都有', () => {
    expect(
      memberParamsOf({ kind: 'extension', extKind: 'topos.other', params: { member: '审阅' } }),
    ).toBeUndefined();
  });
});
