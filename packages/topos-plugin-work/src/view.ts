/**
 * 视图裁剪与注入：每一步只把**与当前推进相关的那一小块树**送进模型上下文。
 *
 * 为什么不整棵树进去：工作区作用域的项可能成百上千，全灌一遍等于用清单把上下文吃光，
 * 而模型每一步真正要回答的只有三个问题——「我现在在哪」「周围有什么」「什么卡住了」。
 * 裁剪面因此定死为五项之并：**当前焦点 + 祖先链 + 同层兄弟 + 直接子项 + 全部受阻项**
 * （spec「视图裁剪注入」）。多一项是浪费，少一项是让模型瞎着走。
 *
 * 两条纪律写在这个文件里，别处不许再有第二份：
 *
 *  1. **注入的全部文本写在事件里**（design §7 推论一）。`WorkView.text` 连同它的
 *     包裹说明一起原样落进 `work.injected`，`session/derive.ts` 只做一次搬运，
 *     不拼任何前缀。否则那段前缀就是"模型看得见却没被记录"的内容，不变量当场破功。
 *  2. **注入必须幂等**。`topos-work-tree/proposal.md` 裁决了「`work.injected` 消息
 *     照常可被压缩遮蔽」，代价就是这一条：树没变就不许重复注入，否则每一步都在制造
 *     新的、要被遮蔽的冗余快照，压缩省下的空间被它们吃回去。
 *
 * 幂等的判据是**内容指纹，不是"这个进程注入过没有"**。指纹取自日志里最近一条
 * **仍然可见**的注入正文：进程内标志在 fork、重放、多运行并发这三种情形下都会给出
 * 错误答案，而日志是共享的唯一真相源；"仍然可见"三个字则接住了压缩——上一条注入被
 * 摘要顶掉之后，同一棵树也必须重发，不然模型的计划就凭空消失了。
 *
 * 本模块**不碰任何 I/O**：吃一份工作项集合，吐一个视图；要落事件时经 `WorkInjectionPort`
 * 这个窄接缝（`SessionLog` 天然满足它）。
 */
import type { SessionEvent, WorkInjectedEvent } from '@topos/core';
import type { StoredRecord } from '@topos/core';
import { maskBoundaryOf } from '@topos/core/extension';

import type { BlockReason, WorkAssignee, WorkId, WorkItem, WorkStatus, WorkView } from './types.js';

/** 树序里的一个位置。深度用于渲染缩进——裁剪会打洞，缩进是模型判断层级的唯一线索。 */
interface WorkNode {
  readonly item: WorkItem;
  readonly depth: number;
}

export interface WorkViewOptions {
  /**
   * 当前焦点。缺省或指向一个不存在的项时按树序回退：
   * 第一个进行中 → 第一个待办 → 第一个受阻。
   */
  readonly focusId?: WorkId | undefined;
}

/**
 * 把集合排成树序（深度优先，同层按输入顺序）。
 *
 * 父项不存在的孤儿按根处理、成环的孤岛补在末尾：这两种形态都由 `work/tree.ts` 在写入口
 * 拦掉，这里既不重复校验也**不静默丢弃**——视图丢一项，模型就永远看不见它。
 */
function flatten(items: readonly WorkItem[]): readonly WorkNode[] {
  const known = new Set(items.map((one) => one.id));
  const roots: WorkItem[] = [];
  const byParent = new Map<WorkId, WorkItem[]>();
  for (const one of items) {
    if (one.parentId !== undefined && known.has(one.parentId)) {
      const siblings = byParent.get(one.parentId) ?? [];
      siblings.push(one);
      byParent.set(one.parentId, siblings);
    } else {
      roots.push(one);
    }
  }

  const out: WorkNode[] = [];
  const visited = new Set<WorkId>();
  const walk = (batch: readonly WorkItem[], depth: number): void => {
    for (const one of batch) {
      if (visited.has(one.id)) {
        continue;
      }
      visited.add(one.id);
      out.push({ item: one, depth });
      walk(byParent.get(one.id) ?? [], depth + 1);
    }
  };
  walk(roots, 0);
  for (const one of items) {
    if (!visited.has(one.id)) {
      out.push({ item: one, depth: 0 });
    }
  }
  return out;
}

/** 有效父标识：指向不存在的父项等同于没有父项（与 `flatten` 同一套判定）。 */
/**
 * 焦点自身 + 它的祖先链（走父指针到顶）。
 *
 * `visited` 只为成环时不死循环——成环本身由 `tree.ts` 在写入侧拦，读侧不该因为
 * 一份坏数据就把整次注入炸掉。
 */
function ancestorChainOf(
  byId: ReadonlyMap<WorkId, WorkItem>,
  focusId: WorkId | undefined,
): ReadonlySet<WorkId> {
  const chain = new Set<WorkId>();
  if (focusId === undefined) {
    return chain;
  }
  let cursor: WorkId | undefined = focusId;
  while (cursor !== undefined && !chain.has(cursor)) {
    chain.add(cursor);
    const node = byId.get(cursor);
    cursor = node === undefined ? undefined : parentKeyOf(node, byId);
  }
  return chain;
}

function parentKeyOf(item: WorkItem, byId: ReadonlyMap<WorkId, WorkItem>): WorkId | undefined {
  return item.parentId !== undefined && byId.has(item.parentId) ? item.parentId : undefined;
}

function resolveFocus(
  nodes: readonly WorkNode[],
  byId: ReadonlyMap<WorkId, WorkItem>,
  requested: WorkId | undefined,
): WorkId | undefined {
  if (requested !== undefined && byId.has(requested)) {
    return requested;
  }
  /*
   * 回退顺序即"下一步最该盯着的东西"。全部终结时没有焦点，视图随之为空——
   * 此时注入一句"没有待办"是纯粹的噪音。
   *
   * **自动回退只在本会话的项里挑，工作区级的一条都不选。**
   *
   * 实测事故：一个刚开的会话（自己一条项都还没有），半个月前卡在等用户应答的
   * `#ledger-system`（工作区级、受阻）被选成了焦点，而用户刚发的是一件毫不相干的新
   * 任务。它随后靠"焦点与祖先链豁免作用域过滤"进了视图——**模型读到的第一段上下文
   * 是另一件事**，而这条路上没有任何一处说得出它为什么在那儿。
   *
   * 这不与「受阻项始终可见」冲突：那条守的是"模型别在自己卡住的地方空转"，
   * 判据里的"自己"就是本会话。跨会话的那些由 `HEADER` 明说要用查询工具取。
   *
   * **显式给的焦点不受这条限制**：那是调用方的决定（用户答完那次追问、要接着做它），
   * 与"没人指定时替它挑一个"是两件事。
   */
  const firstWith = (status: WorkStatus, anyScope = false): WorkId | undefined =>
    nodes.find(
      (node) => node.item.status === status && (anyScope || node.item.scope !== 'workspace'),
    )?.item.id;
  return (
    firstWith('in_progress') ??
    firstWith('pending') ??
    firstWith('blocked') ??
    /*
     * 本会话一条项都没有时才轮到工作区级的，**且只到"在做 / 该做"为止**。
     *
     * 留这一档是为了守住另一条既有裁决：只剩工作区项时，模型正在推进的那一件不该对
     * 它自己不可见。而**受阻的那些不在这一档里**——受阻的定义就是没人在推它，
     * 它可能已经等了几个星期；把它选成一个全新会话的焦点，是拿另一件事去当开场白。
     */
    firstWith('in_progress', true) ??
    firstWith('pending', true)
  );
}

/** 五项之并。这里只算标识集合，作用域过滤与排序交给调用者，好让"并集"这件事保持单一职责。 */
function selectIds(
  items: readonly WorkItem[],
  byId: ReadonlyMap<WorkId, WorkItem>,
  focusId: WorkId | undefined,
): ReadonlySet<WorkId> {
  const selected = new Set<WorkId>();
  // 全部受阻项：**无论埋多深**。受阻的项是推进被卡住的地方，看不见它就等于让模型
  // 在原地空转（spec「受阻项始终可见」）。
  for (const one of items) {
    if (one.status === 'blocked') {
      selected.add(one.id);
    }
  }
  const focus = focusId === undefined ? undefined : byId.get(focusId);
  if (focus === undefined) {
    return selected;
  }

  for (const id of ancestorChainOf(byId, focus.id)) {
    selected.add(id);
  }

  const focusParent = parentKeyOf(focus, byId);
  for (const one of items) {
    // 同层兄弟**按位置取，不按状态过滤**：层就是"同一个父项下的那批兄弟"，
    // 已完成的兄弟正是模型判断"这一层还剩多少"的依据。
    if (parentKeyOf(one, byId) === focusParent) {
      selected.add(one.id);
    }
    // 直接子项，只有一层：再往下是模型自己决定要不要展开的事。
    if (one.parentId === focus.id) {
      selected.add(one.id);
    }
  }
  return selected;
}

const STATUS_LABEL: Readonly<Record<WorkStatus, string>> = {
  pending: '待办',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

/**
 * 受阻原因渲染。**标识必须出现在文本里**：模型要靠它把"用户答完了"和"该恢复哪一项"
 * 对上号，只写一句人类可读的理由等于让它猜。
 */
function describeBlockReason(reason: BlockReason | undefined): string {
  if (reason === undefined) {
    return '受阻';
  }
  switch (reason.kind) {
    case 'awaiting-user':
      return `受阻：等待用户应答 request=${reason.requestId}`;
    case 'awaiting-dependency':
      return `受阻：等待依赖 #${reason.workId}`;
    case 'awaiting-approval':
      return `受阻：等待审批 approval=${reason.approvalId}`;
    case 'awaiting-quota':
      return reason.retryAfterMs === undefined
        ? `受阻：等待配额 ${reason.resource}`
        : `受阻：等待配额 ${reason.resource}，建议 ${reason.retryAfterMs}ms 后重试`;
  }
}

/**
 * 依赖声明的渲染。**每一个前置的标识都要出现在文本里**——与上面那条纪律同一条：
 * 一句「在等依赖」不告诉模型它在等**哪一项**，而它下一步唯一能做的事就是去看那一项。
 *
 * 三条各堵一个失败形态：
 *
 *  - **逐个带上前置此刻的状态**。判据是 `done`（design D1），于是一条 `失败` 的前置
 *    永远不会满足——那是唯一一种"再等下去毫无意义、只能豁免"的形状，而只写标识的话，
 *    它与"还没轮到"在模型眼里长得一模一样。
 *  - **解析不到的前置照样点名**，不省略。省略等于告诉模型这一项的前置比实际少一个，
 *    而运行期它一律按未满足处理（fail closed），两边说的话当场对不上。
 *  - **按声明顺序，不重排**。写下的顺序就是"卡在谁"的取法（design D2）；按标识或时间
 *    重排会让同一棵树每次刷新都可能换一个人。
 *
 * 前置本身**不必在裁剪面里**：它只是被这一行点名，视图收哪些项一条都不受它影响。
 */
function describeDependsOn(
  item: WorkItem,
  byId: ReadonlyMap<WorkId, WorkItem>,
): string | undefined {
  const deps = item.dependsOn ?? [];
  if (deps.length === 0) {
    return undefined;
  }
  const parts = deps.map((id) => {
    const dep = byId.get(id);
    return `#${id} ${dep === undefined ? '查不到' : STATUS_LABEL[dep.status]}`;
  });
  return `依赖：${parts.join('、')}`;
}

/**
 * 豁免标记。**只落盘不呈现等于没留痕**——「豁免必须对用户可见」是这条机制成立的四条
 * 纪律之一（`topos-work-tree/proposal.md` 的集成后裁决），而这段文本就是模型与用户在
 * 这一步看得见的全部内容。
 *
 * 呈现**约束名加理由**，两样都要：只写一句"有豁免"，读的人分不清被推翻的是"这一步必须
 * 做"还是"子项必须先了结"，而这两件事的后果完全不同；只写约束名，那条必填的理由就等于
 * 白填——它存在的意义正是让人事后判得出这次豁免站不站得住。
 *
 * 连带影响：多一个标记会让注入文本的指纹变，于是同一棵树会被重新注入一次。**这是对的**
 * ——树确实变了（模型此刻能推进的东西不一样了），不重发才是错的。
 */
function describeWaivers(item: WorkItem): readonly string[] {
  return (item.waivers ?? []).map((waiver) => `已豁免 ${waiver.constraint}：${waiver.reason}`);
}

function describeAssignee(assignee: WorkAssignee): string | undefined {
  switch (assignee.kind) {
    case 'self':
      return undefined;
    case 'job':
      return `执行者：后台作业 ${assignee.command}`;
    case 'user':
      return '执行者：用户';
    /*
     * 能力块自带的执行者（`topos-pluggable-core` D5）。**报 `extKind` 加它自己那份
     * 参数**，而不是一句「未知」：认不出执行者的项在模型眼里等于没有执行者，而它明明
     * 有一个；而丢掉参数的话，「派给撰稿」与「派给审阅」在这一行里长得一模一样——
     * 那正是本包**不认识**这些参数时最容易犯的错。
     *
     * 本包一个键都不解释，只**如实转述**：`k=v`，值不是原始量就报它的类型名。
     * 猜一个更好看的名字（把 `member` 翻成「成员」）要求本包认识贡献方的词汇表，
     * 而那正是 D5 要去掉的耦合——猜错比不猜更糟。
     */
    case 'extension':
      return `执行者：${assignee.extKind}${describeParams(assignee.params)}`;
  }
}

/** 执行者参数的如实转述。空表即不加括号——一个空括号只是噪声。 */
function describeParams(params: Readonly<Record<string, unknown>>): string {
  const parts = Object.entries(params).map(
    ([key, value]) =>
      `${key}=${typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : typeof value}`,
  );
  return parts.length === 0 ? '' : `（${parts.join('，')}）`;
}

/**
 * 收场原因的**上限**。那句话最长的一份实测有四千多字（起不来的成员把本次装配可用的
 * 全部工具名列了一遍）。整段进每一步的注入，是拿上下文预算换一件已经说清楚的事；
 * 而完整的一份仍在 `WorkItem.terminalReason` 上，`work_query` 取得到。
 */
const TERMINAL_REASON_LIMIT = 200;

/**
 * 没成的那些项**为什么没成**。
 *
 * 此前它是一个只写字段：`terminalReason` 写进了账本，而注入文本、线上视图
 * （`publish.ts` 的 `workItemViewOf`）一处都不发它。实测的后果是一次**配置错误**
 * （成员的专家声明了未注册的工具）在团长眼里只剩一句 `[失败]`，于是它判成"团队执行
 * 通道用不了"，改成自己把活干完——而真正该发生的是把那句话给用户看，让他去改配置。
 *
 * **只摆没成的那几种**。`done` 上的那句话是收尾留言，不是一件待处理的事；
 * 把它一起摆出来会让每一条完成的项都在注入里多占两行。
 */
function describeTerminalReason(item: WorkItem): string | undefined {
  const reason = item.terminalReason?.trim();
  if (reason === undefined || reason === '' || item.status === 'done') {
    return undefined;
  }
  const clipped =
    reason.length > TERMINAL_REASON_LIMIT ? `${reason.slice(0, TERMINAL_REASON_LIMIT)}…` : reason;
  return `原因：${clipped}`;
}

function renderLine(
  node: WorkNode,
  focusId: WorkId | undefined,
  byId: ReadonlyMap<WorkId, WorkItem>,
): string {
  const { item, depth } = node;
  const notes: string[] = [];
  if (item.status === 'blocked') {
    notes.push(describeBlockReason(item.blockReason));
  }
  const terminal = describeTerminalReason(item);
  if (terminal !== undefined) {
    notes.push(terminal);
  }
  // 声明在受阻原因**之后**：前者是"按设计要等谁"，后者是"此刻卡在谁身上"，
  // 两件事并列摆着，模型才看得出一条 blocked 的项是不是还差别的前置。
  const depends = describeDependsOn(item, byId);
  if (depends !== undefined) {
    notes.push(depends);
  }
  notes.push(...describeWaivers(item));
  const assignee = describeAssignee(item.assignee);
  if (assignee !== undefined) {
    notes.push(assignee);
  }
  if (item.id === focusId) {
    notes.push('当前焦点');
  }
  const suffix = notes.length === 0 ? '' : `（${notes.join('；')}）`;
  return `${'  '.repeat(depth)}- #${item.id} [${STATUS_LABEL[item.status]}] ${item.title}${suffix}`;
}

/**
 * 包裹说明。**它是 `WorkView.text` 的一部分**，而不是投影时才拼上去的装饰——
 * 这正是 design §7 推论一要求的形态。
 */
const HEADER =
  '当前工作项（已裁剪：焦点及其上下文与全部受阻项；工作区级的项不在此列，需要时用工作项查询工具取）：';

/**
 * `byId` 是**整棵树的索引，不是裁剪后的那几项**：前置常常落在裁剪面之外，
 * 拿裁剪后的索引去解析会把一个好端端的前置报成「查不到」。
 */
function render(
  nodes: readonly WorkNode[],
  focusId: WorkId | undefined,
  byId: ReadonlyMap<WorkId, WorkItem>,
): string {
  if (nodes.length === 0) {
    return '';
  }
  return [HEADER, ...nodes.map((node) => renderLine(node, focusId, byId))].join('\n');
}

/**
 * 裁剪出一步要注入的视图。**纯函数**：同样的入参永远得到同样的文本，
 * 幂等判据才立得住。
 */
export function buildWorkView(items: readonly WorkItem[], options: WorkViewOptions = {}): WorkView {
  const byId = new Map(items.map((one) => [one.id, one] as const));
  const nodes = flatten(items);
  const focusId = resolveFocus(nodes, byId, options.focusId);
  const selected = selectIds(items, byId, focusId);
  // 作用域过滤**豁免焦点与它的祖先链**，其余四项照过滤。
  //
  // spec 那条 MUST NOT 要防的是**批量**——scenario 写得很清楚：「大量跨会话工作项」
  // 不该占用上下文。而焦点与祖先链是"我现在在哪"的答案，不是背景噪声，数量恒为
  // 一条链。按字面无条件过滤会带来两个荒唐结果：焦点自己被提升成工作区级之后，
  // 模型当场看不见自己正在做的事（而 `rescope` 是一等操作）；工作区级的中间节点
  // 则会在祖先链上留下空洞，让树在模型眼里变成"父项不存在"。
  //
  // 放在最后而不是入口过滤，是为了让"五项之并"始终按**完整的树结构**计算。
  const exempt = ancestorChainOf(byId, focusId);
  const visible = nodes.filter(
    (node) =>
      selected.has(node.item.id) && (node.item.scope !== 'workspace' || exempt.has(node.item.id)),
  );
  return {
    focusId,
    items: visible.map((node) => node.item),
    text: render(visible, focusId, byId),
  };
}

/**
 * 会话日志里注入所需的那两个动作。窄到只剩两个方法，是为了让本模块拿不到删改的能力
 * ——日志只追加。`SessionLog` 结构上满足它，不需要额外适配。
 */
export interface WorkInjectionPort {
  records(options?: { readonly upToSeq?: number }): Promise<readonly StoredRecord<SessionEvent>[]>;
  append(events: readonly SessionEvent[]): Promise<{ from: number; to: number }>;
}

/**
 * 日志里最近一条**仍然可见**的注入正文，即幂等比对的指纹。
 *
 * "仍然可见"= 序号在最后一次压缩边界之后。被摘要顶掉的注入对模型来说已经不存在了，
 * 拿它当指纹会得出"已经注入过"的错误结论，模型的计划就此凭空消失
 * （`topos-work-tree/proposal.md` 的裁决正是靠这一条才成立）。
 */
export function lastVisibleWorkInjection(
  records: readonly StoredRecord<SessionEvent>[],
  audience?: Readonly<Record<string, string>>,
): string | undefined {
  const boundary = maskBoundaryOf(records, audience);
  let last: string | undefined;
  for (const record of records) {
    if (record.value.type === 'work.injected' && record.seq > boundary) {
      last = record.value.text;
    }
  }
  return last;
}

export interface InjectWorkViewOptions {
  readonly log: WorkInjectionPort;
  readonly items: readonly WorkItem[];
  readonly focusId?: WorkId | undefined;
  /** 当前请求受众；用于忽略其他运行的受限压缩边界。 */
  readonly audience?: Readonly<Record<string, string>> | undefined;
  /** 事件时间戳。由调用方给——本模块不读时钟，纯函数性质才守得住。 */
  readonly at?: number | undefined;
}

export type WorkInjectionSkipReason =
  /** 裁剪后没有任何可注入的项。 */
  | 'empty'
  /** 与最近一条仍然可见的注入逐字相同。 */
  | 'unchanged';

export interface WorkInjectionResult {
  readonly injected: boolean;
  readonly view: WorkView;
  /** 未注入时的原因。只供遥测与排查，判定不看它。 */
  readonly skipped?: WorkInjectionSkipReason | undefined;
}

/**
 * 幂等地注入一步的工作项视图。
 *
 * 返回值里带着视图本身，因为调用方（循环）无论注没注入都要知道"模型现在看得见什么"。
 */
export async function injectWorkView(options: InjectWorkViewOptions): Promise<WorkInjectionResult> {
  const view = buildWorkView(
    options.items,
    options.focusId === undefined ? {} : { focusId: options.focusId },
  );
  if (view.items.length === 0) {
    return { injected: false, view, skipped: 'empty' };
  }

  const previous = lastVisibleWorkInjection(await options.log.records(), options.audience);
  if (previous === view.text) {
    return { injected: false, view, skipped: 'unchanged' };
  }

  const base = {
    type: 'work.injected',
    text: view.text,
    workIds: view.items.map((one) => one.id),
  } as const;
  const event: WorkInjectedEvent = options.at === undefined ? base : { ...base, at: options.at };
  await options.log.append([event]);
  return { injected: true, view };
}
