import type { UiProjectionContext, UiRowMutation } from '@topos/ui-extension';
import { memberIdentityOf } from '@topos/plugin-subagent/ui';

export const owner = '@topos/plugin-team';
export interface MemberView {
  readonly id: string;
  readonly workId: string;
  readonly kind: 'member';
  readonly name: string;
  readonly preview: string;
  readonly workTitle?: string | undefined;
  readonly expert?: string | undefined;
  readonly status?: string | undefined;
  readonly locator?: string | undefined;
  readonly reason?: string | undefined;
  readonly frozen: boolean;
}
const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

export function projectMember(
  event: Readonly<Record<string, unknown>>,
  context: UiProjectionContext,
): readonly UiRowMutation[] {
  if (
    !['member.started', 'member.status', 'member.report'].includes(String(event.type)) ||
    typeof event.member !== 'string' ||
    typeof event.workItemId !== 'string' ||
    event.workItemId === ''
  ) {
    return [];
  }
  const id = `${owner}:member:${JSON.stringify([event.member, event.workItemId])}`;
  const existing = context.ownedRows.find((row) => row.id === id)?.payload as
    MemberView | undefined;
  const fields = mergedFields(existing, event);
  const view: MemberView = {
    ...fields,
    id,
    kind: 'member',
    workId: event.workItemId,
    name: event.member,
    frozen: fields.status !== undefined && fields.status !== 'running',
  };
  const identity = memberIdentityOf(view.name, view.expert ?? '');
  return [
    {
      op: 'upsert',
      row: {
        id,
        kind: 'extension',
        group: 'members',
        text: view.preview,
        payload: view,
        status: view.status,
        frozen: view.frozen,
        displayIdentity: { namespace: 'work-item', key: view.workId, priority: 10 },
        references: [{ namespace: 'workTitle', key: view.workId, label: view.workTitle ?? '' }],
        activity: {
          agent: view.expert,
          kind: 'member',
          title: view.workTitle ?? view.preview,
          label: view.name || '成员',
          status: view.status,
          tone: identity.tone,
          icon: identity.icon,
        },
      },
    },
  ];
}

interface MemberFields {
  readonly preview: string;
  /** 领的是什么活。**起手那一帧记下，后续任何一帧都不覆盖**（见 `GuiRow.workTitle`）。 */
  readonly workTitle?: string | undefined;
  readonly expert?: string | undefined;
  readonly status?: string | undefined;
  readonly locator?: string | undefined;
  readonly reason?: string | undefined;
}

/**
 * 三种帧各自只覆盖它说得出的字段，其余留住旧值。
 *
 * **续传的消费者可能先看到状态、后看到开始**（协议里三帧都带定位信息正是为了这件事），
 * 因此这里一律"新的有就用新的，没有就留旧的"——反过来写会让一帧状态把专家名抹掉。
 */
function mergedFields(
  existing: MemberView | undefined,
  event: Record<string, unknown>,
): MemberFields {
  const base: MemberFields = {
    preview: existing?.preview ?? '',
    workTitle: existing?.workTitle,
    expert: existing?.expert,
    status: existing?.status,
    locator: existing?.locator,
    ...(existing?.reason === undefined ? {} : { reason: existing.reason }),
  };
  if (event.type === 'member.started') {
    /*
     * **开始帧描述的是更早的那一刻，不许把已经收场的那位打回运行中。**
     *
     * 这一支此前无条件写 `'running'`、无条件用任务盖掉 `preview`——与上面那条规矩
     * 正好相反。续传时消费者真的会先看到报告、后看到开始（协议让三帧都带定位信息
     * 就是为了这件事），那时它把终态抹成运行中：卡片永远转圈、`frozen` 变回 `false`，
     * 而黑板的触发器判的正是终态（`use-team-board.ts` 的 `isDoneStatus`），于是那位
     * 成员的结论一辈子不上屏，全链路零报错。
     *
     * 所以状态**只在还没有状态时**才补 `'running'`（正常帧序下就是这一档：协议里
     * 状态是必填的，起手那一帧本来就不带状态）；任务同理，收场之后 `preview` 已经是
     * 结论，那才是用户此刻要看的东西。
     */
    const settled = base.status !== undefined && base.status !== 'running';
    return {
      ...base,
      preview: settled ? base.preview : (stringOf(event.task) ?? base.preview),
      /*
       * **标题另存一份，且不受 `settled` 那道闸管**（见 `GuiRow.workTitle`）。
       * 上一行的 `preview` 收场之后要让位给结论，而回查标题的人此刻仍然需要
       * "它领的是什么活"。续传先报告后起手那个次序里，这一帧是标题唯一的来源，
       * 跟着 `settled` 一起跳过就等于永远拿不到它。
       */
      workTitle: stringOf(event.task) ?? base.workTitle,
      expert: stringOf(event.expert) ?? base.expert,
      status: base.status ?? 'running',
    };
  }
  if (event.type === 'member.status') {
    /*
     * **收场原因只在这一帧上**（报告帧按协议根本没有这个字段），而它是一张写着「失败」
     * 的名册卡上唯一说得出"为什么"的东西。此前这里一个字都没读——原因就在事件里躺着，
     * 屏幕上却一片空白，且没有任何一处会报错（子代理那一路是同一个洞，同一次修）。
     *
     * 取值用 `stringOf` 而不是判真值：**空串与缺席是两件事**（见 `GuiRow.reason`）。
     * 落回旧值也不能少——续传会重发状态帧，而 `reason` 是可选的：这一帧没写不等于
     * 原因没了，抹掉的话那句话会在一次重连之后凭空消失。
     */
    const reason = stringOf(event.reason) ?? base.reason;
    return {
      ...base,
      status: stringOf(event.status) ?? base.status,
      ...(reason === undefined ? {} : { reason }),
    };
  }
  /*
   * 报告把任务换成结论：那一刻用户要看的是"它得出了什么"，不是"它领了什么活"。
   *
   * **但空结论不是结论，不许拿它盖掉任务正文。** `summary` 在协议里是必填的，跑砸与
   * 被叫停时它就是空串（插件那一侧跑一次真的失败录下来的三帧：
   * `{ status: 'failed', summary: '' }`）。原来这里只判"是不是字符串"，于是 `started`
   * 帧带来的任务当场被抹平——那张卡就此整个空掉，而任务正文是那一刻唯一还说得出
   * "它在干什么"的东西。
   */
  const summary = stringOf(event.summary);
  return {
    ...base,
    preview: summary === undefined || summary === '' ? base.preview : summary,
    status: stringOf(event.status) ?? base.status,
    locator: stringOf(event.locator) ?? base.locator,
  };
}
