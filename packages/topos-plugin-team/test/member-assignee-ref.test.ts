/**
 * **成员名是身份，不是参数**（`topos-team-orchestration` D1）。
 *
 * `ExtensionAssignee` 从此有两栏各说一件事：`ref` 是这一支执行者的**实例身份**
 * （它上线），`params` 是执行体自己认识的参数（它不上线）。协议那条
 * 「执行者的参数不上线」的裁决因此一个字都不用改。
 *
 * 冗余是**有意的**：`params.member` 保留不删，因为 `memberParamsOf` 是编排权判定的
 * 支点（`authority.ts`），它逐字段校验类型而不是 `as`——那条纪律不该为省一个字段而
 * 放弃。
 *
 * **这条锁换过一次形态。** 从前两栏装的是同一个字符串（裸成员名），这里比的就是
 * `assignee.ref === memberParamsOf(assignee)`。`ref` 改成带团队限定之后那句话不再成立，
 * 而"只改一处"仍然必须红——判据因此挪到 `test/member-ref.test.ts` 的 Wire 一节
 * （`memberOfRef(ref)` 拆回来等于入参）。这里留下的是**另一半**：`params.member` 装的
 * 仍是裸成员名，而它是编排权那条路上唯一的取值。
 */
import { describe, expect, it } from 'vitest';

import { MEMBER_ASSIGNEE_KIND, memberAssignee, memberParamsOf } from '@/types';

/** 几个刻意不同形态的成员名：中文、英文、带连字符、带空格。 */
const NAMES = ['审阅', 'researcher', 'data-analyst', '排障 工程师'] as const;

const TEAM = '交付团队';

describe('成员执行者的身份与参数在类型上分开', () => {
  it('`params.member` 装的是裸成员名——编排权按它判，它一个字都不带团队限定', () => {
    expect(NAMES.map((name) => memberParamsOf(memberAssignee(TEAM, name)))).toEqual([...NAMES]);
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
