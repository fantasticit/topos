/**
 * 子代理三类事件 → 转录里的子代理行。**从 `transcript-model.ts` 分出来**：那份文件
 * 又顶到了有效行上限，而子代理与成员（`transcript-member.ts`）本来就是对称的两块，
 * 一块在外一块在内只是历史。
 *
 * ## 归一键是子代理自己的标识
 *
 * 与成员那一支不同：子代理是**匿名的一次性上下文防火墙**，协议给了它一个 `id`，
 * 那就是这次执行的键；成员是团里的具名身份，键得靠「成员 + 工作项」拼出来。
 *
 * ## 三种帧各自只覆盖它说得出的字段
 *
 * 断线续传的消费者**可能先看到报告、后看到开始**（协议里三帧都带定位信息正是为了
 * 这件事），所以字段一律"新的有就用新的，没有就留旧的"。
 */
import { upsertNamed } from '@/features/conversation/model/transcript/transcript-rows.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * 子代理行的行标识前缀。**格式只在这里定义一次。**
 *
 * 反向那一步（从行标识回到子代理标识）现在有了第二个消费者：`subagent-log.ts` 要
 * 拿它算出"这个子代理的日志叫什么"。两处各写一遍 `'subagent-'` 的下场与会话标识
 * 那一侧一字不差——改前缀那天，回读入口会安静地指到一条不存在的会话，而屏幕上
 * 只会写「尚未留下记录」，没有任何一处报错。
 */
const SUBAGENT_ROW_PREFIX = 'subagent-';

/** 一个子代理在转录里那一行的标识。 */
export function subagentRowIdOf(subagentId: string): string {
  return `${SUBAGENT_ROW_PREFIX}${subagentId}`;
}

/**
 * 从行标识回到子代理标识，**不是子代理行就没有**。
 *
 * 空标识也算没有：`subagent-` 后面什么都不剩时，拼出来的会话标识会退化成父会话
 * 加一段光秃秃的记号，而那不指向任何一份真实的日志。
 */
export function subagentIdOfRow(rowId: string): string | undefined {
  if (!rowId.startsWith(SUBAGENT_ROW_PREFIX)) {
    return undefined;
  }
  const subagentId = rowId.slice(SUBAGENT_ROW_PREFIX.length);
  return subagentId === '' ? undefined : subagentId;
}

interface SubagentFields {
  readonly preview: string;
  /** 领的是什么活。**起手那一帧记下，后续任何一帧都不覆盖**（见 `GuiRow.workTitle`）。 */
  readonly workTitle?: string | undefined;
  readonly status?: string | undefined;
  readonly name?: string | undefined;
  readonly parentId?: string | undefined;
  readonly locator?: string | undefined;
  readonly reason?: string | undefined;
}

/**
 * 三种帧各自只覆盖它说得出的字段，其余留住旧值。
 *
 * 抽成纯函数不只是为了复杂度：它是这一整块**唯一**做判断的地方，而它做的每一条
 * 判断都属于"哪个字段该被哪一帧覆盖"这一个问题。留在上面那个函数里，它会和
 * "行标识怎么拼""插在哪一轮"混成一坨。
 */
function mergedFields(
  existing: GuiRow | undefined,
  event: Record<string, unknown>,
): SubagentFields {
  const base: SubagentFields = {
    preview: existing?.preview ?? '',
    workTitle: existing?.workTitle,
    status: existing?.status,
    name: existing?.name,
    parentId: stringOf(event.parentId) ?? existing?.parentId,
    locator: existing?.locator,
    reason: existing?.reason,
  };
  if (event.type === 'subagent.started') {
    return {
      ...base,
      name: stringOf(event.expert) ?? base.name,
      preview: stringOf(event.task) ?? '',
      // 标题另存一份：`preview` 收到报告后要让位给结论（见 `GuiRow.workTitle`）。
      workTitle: stringOf(event.task) ?? base.workTitle,
      status: 'running',
    };
  }
  if (event.type === 'subagent.status') {
    /*
     * **收场原因只在这一帧上**（报告帧按协议根本没有这个字段），而它是一张写着「失败」
     * 的卡上唯一说得出"为什么"的东西。此前这里一个字都没读——原因就在事件里躺着，
     * 屏幕上却一片空白，且没有任何一处会报错。
     *
     * 取值用 `stringOf` 而不是 `??` 兜真值：**空串与缺席是两件事**（见 `GuiRow.reason`），
     * `stringOf('')` 给的是 `''`，只有真的没写这个键才落回旧值。
     */
    return {
      ...base,
      status: stringOf(event.status) ?? base.status,
      reason: stringOf(event.reason) ?? base.reason,
    };
  }
  /*
   * **空结论不是结论，不许拿它盖掉任务正文。**
   *
   * `summary` 在协议里是必填的，失败与被中断时它就是空串（插件那一侧跑一次真的失败
   * 录下来的三帧：`{ status: 'failed', summary: '' }`）。原来这里只判"是不是字符串"，
   * 于是 `started` 帧带来的任务当场被抹平——那张卡就此整个空掉，而任务正文是那一刻
   * 唯一还说得出"它在干什么"的东西。
   */
  const summary = stringOf(event.summary);
  return {
    ...base,
    /*
     * **报告帧也带得出专家名了**（协议次版本 24）。这是历史回放里唯一说得出"派的是谁"
     * 的来路——日志里没有 `subagent.started`，那一行是从会话事件投影出来的。
     *
     * 落回 `base.name` 而不是覆盖成空：实时那条链上 `subagent.started` 早就写过一次，
     * 而报告帧上这一格是可选的（没点专家、或次版本 24 之前落的老日志都可能缺）。
     * **缺席时一个字都不编**，那一行随后退到类别词（`agent-identity.ts` 的 `processTitle`）。
     */
    name: stringOf(event.expert) ?? base.name,
    preview: summary === undefined || summary === '' ? base.preview : summary,
    status: stringOf(event.status) ?? base.status,
    locator: stringOf(event.locator) ?? base.locator,
  };
}

export function applySubagent(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  const id = subagentRowIdOf(stringOf(event.id) ?? `sa-${seq}`);
  const rows = [...state.rows];
  const next = mergedFields(
    rows.find((row) => row.id === id),
    event,
  );
  return {
    rows: upsertNamed(
      rows,
      {
        id,
        kind: 'subagent',
        seq,
        frozen: next.status !== undefined && next.status !== 'running',
        preview: next.preview,
        ...(next.workTitle === undefined ? {} : { workTitle: next.workTitle }),
        ...(next.status === undefined ? {} : { status: next.status }),
        ...(next.name === undefined ? {} : { name: next.name }),
        // 没有原因就**不写这个键**：写一个 `undefined` 与写一个空串在下游是同一种形态。
        ...(next.reason === undefined ? {} : { reason: next.reason }),
        ...(next.parentId === undefined ? {} : { parentId: next.parentId }),
        ...(next.locator === undefined ? {} : { locator: next.locator }),
      },
      runId,
    ),
    lastSeq: seq,
    seen,
  };
}
