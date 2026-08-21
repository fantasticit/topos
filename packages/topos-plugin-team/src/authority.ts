/**
 * 编排权：**一次工作项操作，这个调用者做不做得了**。
 *
 * spec 的两句话就是本文件的全部内容：团长可在任意层级创建工作项并指派给成员；
 * 成员只能创建自身节点的子项，且指派对象只能是自己。**该约束由工具层校验，
 * MUST NOT 仅依赖提示词**——所以这里一个字的提示词都没有，判定只看三样东西：
 * 调用者是谁、这次操作是什么、树长什么样。
 *
 * **每一种操作都要有自己的分支**：落到兜底那条上，拒绝理由会变成"不认识的操作类型"，
 * 读起来像个 bug 而不像一条规则——而模型据以改道的正是那句话。`waive` 的裁决见下方。
 *
 * 四条形态上的决定，改之前先读：
 *
 *  1. **纯判定，唯一判定。** 本模块不落盘、不改树、不认识存储，同参两次逐字相同。
 *     工具层把它接进去之后**不许再自己判一遍**——判两遍必然漂移出两套结论，
 *     而漂移的那一刻，模型会发现"同一个操作换个入口就成了"。
 *  2. **拒绝走返回值通道，不抛异常**（与 `work/tree.ts`、工具面同规矩）。抛出去的异常
 *     在循环里被裹成一句泛化的「工具失败」，模型看不到自己错在哪，只会再试一次。
 *     连一个形状都不对的操作也返回拒绝，而不是把栈抛给调用方。
 *  3. **身份是参数，不是入参里的字段。** `TeamActor` 由装配点注入；模型能填的只有
 *     `operation`，而 `WorkOperation` 里没有任何身份字段。本模块也**不导出**任何
 *     能从文本 / JSON 造出 `TeamActor` 的函数——模型没有一条路径能自称是团长。
 *  4. **权威跟着"指派"走，不跟着"谁建的"走。** 树里根本没记谁建的（`origin` 只记
 *     来源类别，且明写不参与判定）。于是"我的节点"= 指派给我的那些项，
 *     而成员建出来的项要么指派给自己、要么是一条挂在自己节点下的后台作业，
 *     后者的归属**由父项推导**（见 `ownedBy`），因此这条规则沿子树自然递归。
 */
import {
  dispatchKeyOf,
  type WorkAssignee,
  type WorkItem,
  type WorkOperation,
} from '@topos/plugin-work';

import { memberParamsOf, type MemberName, type TeamActor, type TeamConfig } from './types.js';

/** 判定用得到的全部上下文。**团队配置是必需的**，否则"是不是本团成员"没处判。 */
export interface TeamAuthorityContext {
  readonly team: TeamConfig;
  /** 当前的工作项集合。只读，本模块一个字节都不改它。 */
  readonly items: readonly WorkItem[];
}

/**
 * 判定结果。
 *
 * 只有两种拒绝码，且**刻意分开**：`not-authorized` 是"你没这个权"，
 * `member-not-found` 是"配置与调用对不上"。合成一个码，一次越权尝试与一次配置漂移
 * 在诊断里就分不开了，而这两者的修法完全不同。
 */
export type TeamAuthorization =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: 'not-authorized' | 'member-not-found';
      readonly message: string;
    };

const ALLOWED: TeamAuthorization = Object.freeze({ ok: true });

function deny(code: 'not-authorized' | 'member-not-found', message: string): TeamAuthorization {
  return Object.freeze({ ok: false as const, code, message });
}

function memberOf(team: TeamConfig, name: string): boolean {
  return team.members.some((member) => member.name === name);
}

function find(items: readonly WorkItem[], id: string): WorkItem | undefined {
  return items.find((item) => item.id === id);
}

/**
 * 这一项是不是"我的节点"：指派给我，且指名道姓。
 *
 * **作业项的归属由父项推导，不加字段。** 一条后台作业是叶子——它不指派任何人干活，
 * 只是把一次命令登记成可枚举、可取消、有孤儿回收的一项，于是"谁的节点下的作业就是谁的"
 * 这句话是从树的形状里读出来的，不需要再写一遍。多一个字段就多一份会漂移的真相，
 * 而漂移的那一刻，同一条作业在两处判定里会有两个负责人。
 *
 * 上溯有步数上限：父链成环在类型上到不了（`work/tree.ts` 判环），在数据上到得了
 * （这些项可能来自另一个版本写下的记录），而一次判定不该因为一份坏数据挂住。
 */
function ownedBy(
  items: readonly WorkItem[],
  item: WorkItem | undefined,
  member: MemberName,
): boolean {
  let cursor = item;
  for (let hop = 0; cursor !== undefined && cursor.assignee.kind === 'job'; hop += 1) {
    if (hop >= items.length) {
      // 上溯的步数已经超过树上的项数，只可能是撞上了环。认不出归属就不放行。
      return false;
    }
    cursor = cursor.parentId === undefined ? undefined : find(items, cursor.parentId);
  }
  return cursor !== undefined && memberParamsOf(cursor.assignee) === member;
}

/**
 * 成员建项时的指派对象**必须是指名道姓的自己**。
 *
 * 为什么连 `self` 都不放行：`self` 在团队语境里是不可归因的——事后没人答得出这一项是
 * 谁的，而"这是谁的节点"正是成员能不能在它下面建子项的唯一判据。让归属在数据里写得出
 * 名字，比省掉一次转换重要。装配点在成员身份下应把缺省的 `self` 填成该成员本人。
 */
function assignsToSelf(assignee: WorkAssignee, member: MemberName): boolean {
  return memberParamsOf(assignee) === member;
}

/**
 * 成员建项时，执行者只有两种放得过去：**指名道姓的自己**，或**一条后台作业**。
 *
 * 为什么作业不在禁令里——判据与豁免那条逐字同形：这条禁令**减少能力，还是只降低可观测性**？
 * 编排权只管 `work_create`，完全不管工具面：成员现在就能直接调命令执行工具，禁令一步都拦不住。
 * 它挡住的只是「把这条命令登记成一项」，于是把成员推向更差的那条路——一次不可取消的同步调用。
 *
 * 子代理则**必须**留在禁令里：那是按成员数展开的扇出，一个成员派出去的子代理还能再派，
 * 正是编排权这条规则存在的理由。这不是保守，这是编排权的定义。用户与 `self` 同样留着：
 * 前者是把活转包给团外，后者在团队语境里不可归因（见 `assignsToSelf`）。
 */
function memberMayAssign(assignee: WorkAssignee, member: MemberName): boolean {
  return assignsToSelf(assignee, member) || assignee.kind === 'job';
}

/** 团长指派的对象若不在花名册上，那是配置与调用对不上，不是越权。 */
function assigneeKnown(team: TeamConfig, assignee: WorkAssignee): TeamAuthorization {
  const named = memberParamsOf(assignee);
  if (named !== undefined && !memberOf(team, named)) {
    return deny(
      'member-not-found',
      `团队 ${team.name} 里没有成员 ${named}；已登记的成员：` +
        `${team.members.map((entry) => entry.name).join(' / ')}`,
    );
  }
  return ALLOWED;
}

function authorizeMemberCreate(
  member: MemberName,
  item: WorkItem,
  context: TeamAuthorityContext,
): TeamAuthorization {
  if (!memberMayAssign(item.assignee, member)) {
    return deny(
      'not-authorized',
      `成员 ${member} 不能把工作项 ${item.id} 指派给 ${dispatchKeyOf(item.assignee)}；` +
        `只能指派给自己，或指派给自己节点下的后台作业（job）——想让别人干活，只能向团长报告`,
    );
  }
  if (item.parentId === undefined) {
    // 根层没有父项，因而不是任何人的节点；成员在那里建项就是在给整场会话开新主线。
    return deny('not-authorized', `成员 ${member} 只能在自己负责的节点下建子项，不能在根层建项`);
  }
  if (!ownedBy(context.items, find(context.items, item.parentId), member)) {
    return deny(
      'not-authorized',
      `工作项 ${item.parentId} 不是成员 ${member} 负责的节点；成员只能在自己的节点下建子项`,
    );
  }
  return ALLOWED;
}

/**
 * 成员改一项的前提：那一项现在就归它——直接指派给它，或是它节点下的一条作业。
 * 改**别人的**项一律拒绝，别人节点下的作业同样是别人的。
 *
 * 推进与取消走的是同一条闸门：**只放开建作业，等于给了成员一个建完就动不了的项**，
 * 而那比不让建更糟——树上会攒下一批没人收得掉的作业。
 */
function authorizeMemberTouch(
  member: MemberName,
  id: string,
  context: TeamAuthorityContext,
): TeamAuthorization {
  const target = find(context.items, id);
  if (target === undefined) {
    return deny('not-authorized', `工作项 ${id} 不在这棵树上；判不出归属就不放行`);
  }
  if (!ownedBy(context.items, target, member)) {
    return deny('not-authorized', `工作项 ${id} 不是指派给成员 ${member} 的，它动不了`);
  }
  return ALLOWED;
}

function authorizeMember(
  member: MemberName,
  operation: WorkOperation,
  context: TeamAuthorityContext,
): TeamAuthorization {
  switch (operation.kind) {
    case 'create': {
      const known = assigneeKnown(context.team, operation.item.assignee);
      return known.ok ? authorizeMemberCreate(member, operation.item, context) : known;
    }
    case 'update': {
      const touch = authorizeMemberTouch(member, operation.id, context);
      if (!touch.ok || operation.assignee === undefined) {
        return touch;
      }
      // 改指派是另一条通往"给别人派活"的路。换条路的越权仍是越权。
      return assignsToSelf(operation.assignee, member)
        ? ALLOWED
        : deny('not-authorized', `成员 ${member} 不能把工作项转派给别人`);
    }
    case 'rescope':
    case 'reopen':
      return authorizeMemberTouch(member, operation.id, context);
    case 'waive':
      /*
       * 豁免：**与推进、重开同一条闸门——自己的项可以，别人的不行**。
       *
       * 判据用的是编排权那条裁决自己的判据：这条禁令**减少能力，还是只降低可观测性**？
       * 答案是后者。禁掉成员豁免之后，想跳过一个永久失败的必经项，现成的路还有两条，
       * 而且**两条都已经被本模块放行**：
       *
       *  - 把那一项 `reopen` 再标 `done`——树上从此写着"这一步完成了"，一句假话；
       *  - 把父项标 `cancelled`，让终态不变量的级联把整棵子树连别人的子项一起收掉。
       *
       * 两条路都到得了同一个树状态，却都不留"这里有一条硬约束被推翻过"的痕迹。
       * 所以禁令拦不住效果，只拦得住留痕——与「放开 job」逐字同形。
       *
       * 它也**不是**子代理那一类：豁免不按成员数扇出，不指派任何人干活，
       * 只作用在指派给自己的那一项上。想豁免别人的项，仍旧只能向团长报告。
       */
      return authorizeMemberTouch(member, operation.id, context);
    default:
      // 类型上到不了这里，数据上到得了（操作可能来自另一个版本的调用方）。
      // **不认识就不放行**：认不出的操作按最严处理，而不是按"大概没事"。
      return deny(
        'not-authorized',
        `不认识的操作类型 ${String((operation as { kind?: unknown }).kind)}；认不出就不放行`,
      );
  }
}

/**
 * 判定一次工作项操作。
 *
 * @param actor 调用者身份。**由装配点注入**——它不来自模型的任何一次输入。
 * @param operation 这次操作。模型能影响的全部内容都在这里，而这里没有身份字段。
 * @param context 团队配置与当前的工作项集合。
 */
export function authorize(
  actor: TeamActor,
  operation: WorkOperation,
  context: TeamAuthorityContext,
): TeamAuthorization {
  if (actor.team !== context.team.name) {
    // 一次装配错误（把 A 团的身份配到 B 团的树上）不该变成一次越权，fail closed。
    return deny(
      'not-authorized',
      `调用者属于团队 ${actor.team}，但这棵树属于 ${context.team.name}`,
    );
  }
  if (actor.role === 'leader') {
    // 团长：任意层级、任意成员。唯一还要看的是"指派给的那个人存不存在"。
    return operation.kind === 'create'
      ? assigneeKnown(context.team, operation.item.assignee)
      : ALLOWED;
  }
  if (actor.role !== 'member') {
    return deny('not-authorized', `不认识的团队角色 ${String(actor.role)}；认不出就不放行`);
  }
  const member = actor.member;
  if (member === undefined || member === '') {
    // 自称成员却不给名字：没有名字就没有"自己的节点"，这条判定整个失去支点。
    return deny('not-authorized', `团队 ${actor.team} 的成员身份没有成员名，判不出归属`);
  }
  if (!memberOf(context.team, member)) {
    return deny(
      'member-not-found',
      `团队 ${context.team.name} 里没有成员 ${member}；这份身份与配置对不上`,
    );
  }
  return authorizeMember(member, operation, context);
}
