/**
 * 成员卡界面的数据形状（硬切 C6-6，自 App `team-experts.ts` / `team-board-data.ts` 迁入）。
 * 浏览器安全：只依赖本插件的线上形状与游标窄模块。
 */
import { seededIdentityOf, type AgentIdentity } from '@topos/ui/shared/lib/agent-identity.js';

import { emptyCursor, unreadCountOf, type BlackboardCursor } from '../blackboard-cursor.js';
import type { MemberCardPayload } from '../protocol/member-cards.js';

/** 名册上的一位成员（一张成员卡的快照，见 `protocol/member-cards.ts`）。 */
export type TeamMemberRow = MemberCardPayload;

export interface BoardEntry {
  readonly seq: number;
  readonly by: string;
  readonly topic: string;
  readonly content: string;
  readonly at: number;
}

/** 卡片界面读到的那块黑板：记录、团长的游标，以及这条会话里**有卡的**工作项。 */
export interface CardBoard {
  readonly entries: readonly BoardEntry[];
  readonly cursor: BlackboardCursor;
  readonly owned: ReadonlySet<string>;
}

export function emptyCardBoard(): CardBoard {
  return { entries: [], cursor: emptyCursor(), owned: new Set() };
}

export { unreadCountOf };

/**
 * **写下这条留言的那个人**是谁：黑板上的 `by` 是成员名，名册里查得到就跟着那一位走（同名同色同
 * 图标）；查不到的（团长自己写的那些）按名字定色、名字原样显示，**不去专家表里认亲**。
 */
export function signerIdentityOf(by: string, members: readonly TeamMemberRow[]): AgentIdentity {
  const member = members.find((row) => row.member === by);
  return seededIdentityOf(by, member?.expert ?? '');
}
