/**
 * **排队与放行**：撞上并发上限的那些提交，什么时候轮到它们、以及怎么把它们停掉。
 *
 * 摆在自己的文件里而不是写进 `host.ts`，直接理由是那份文件顶着 `max-lines` 的 500 行
 * 硬顶；但即使没有那条限制，这一摊也自成一件事——它只认识"预算"与"会话表"两样东西，
 * 一个字节的运行、传输、工作区都不碰。
 *
 * ## 这里修的是什么
 *
 * `ToposHost.submit` 撞上预算满时把这一句压进队列、相位记 `queued`。在这份文件之前，
 * **唯一的出队点**在 run driver 的收尾里，而它取的是 `dequeue(自己那条会话)`
 * （那个方法此后已退役，理由见 `session-table.ts` 原地留的那段说明）：
 * 于是一条被**别人**占满预算而排队的会话永远没人来跑它。用户看到的是「任务列表里
 * 一条任务一直显示排队中」，而且**停不掉**——`SessionTable.interrupt` 只调 `abort`，
 * 那个回调是运行真跑起来时才绑的，排队的这条根本没有。两条路都不通，只能重启客户端。
 *
 * `RunBudget` 上原本有一组 `waiters` 与一个 `wait()`，**零消费者**——也就是说这条唤醒
 * 的路从写下来那天起就没接线。现在它换成了 `onRelease`，本模块是它唯一的订阅方。
 */
import type { RunBudget } from './budget.js';
import type { SessionTable } from './session-table.js';
import type { InputImages, QueuedInput, QueuedItem, SessionPhase } from './types.js';
import { hasInputImages } from './input-images.js';
import { isHostError } from './errors.js';

/** 控制面队列快照显式列白名单，认领者的私有状态和授权参数不出宿主。 */
export function publicQueueItems(
  inputs: readonly {
    readonly id: string;
    readonly text: string;
    readonly at: number;
    readonly annotations?: QueuedItem['annotations'] | undefined;
    readonly imageAttachmentPaths?: readonly string[];
    readonly delivery?: 'steer' | undefined;
  }[],
): QueuedItem[] {
  return inputs.map((input) => ({
    id: input.id,
    text: input.text,
    at: input.at,
    ...(input.annotations === undefined ? {} : { annotations: input.annotations }),
    ...(hasInputImages(input) ? { hasImageAttachments: true } : {}),
    ...(input.delivery === 'steer' ? { delivery: 'steer' as const } : {}),
  }));
}

/**
 * 本模块要用到的宿主那几件事。**收窄到四样**，与 `ScheduleLoopStore` 同一条规矩：
 * 多出来的每一个方法都会变成用例里那份替身不得不实现、却根本不碰的东西。
 */
export interface RunQueueHost {
  readonly runBudget: Pick<RunBudget, 'full'>;
  readonly sessions: Pick<
    SessionTable,
    | 'list'
    | 'enqueue'
    | 'claimQueued'
    | 'beginDispatch'
    | 'releaseDispatch'
    | 'requeueFront'
    | 'hasBacklog'
    | 'clearQueue'
    | 'get'
    | 'queueOf'
    | 'dispatchingIdOf'
    | 'beginQueuedEdit'
    | 'endQueuedEdit'
    | 'reorderQueue'
    | 'removeQueued'
    | 'updateQueued'
  >;
  /**
   * 掐掉这条会话**当前那一轮**（连带成员，长驻进程不动），**但不碰队列**。
   *
   * 与 `interruptSession` 的区别就是那一半：按停止是「这件事别干了」，所以它还要清
   * 队列；插队是「先干这个」，清了队列就把用户其余排着的话一起删了。
   */
  abortCurrentRun(sessionId: string, reason: string): void;
  emitStatus(sessionId: string, phase: SessionPhase, reason?: string, stopped?: boolean): void;
  /**
   * 队列变了，把全量快照发给订着这条会话的客户端。
   *
   * **每一处动了队列的地方都要叫它一次**，包括看起来没人关心的那些（放行失败回填
   * 队首、用户按停止清空）：界面那一份是照快照整体替换的，漏一次它就停在旧样子，
   * 而没有任何一处会报错——这与 `emitStatus` 漏播的形态一模一样。
   */
  emitQueue(sessionId: string): void;
  /**
   * 放行队里那一句。**不是 `submit`**：那一条会再判一次"该不该排队"，而这一句正是
   * 从队列里认领出来的——它自己就是那个 backlog，于是判据必然答"该排"，这条会话
   * 一句话都跑不动。理由与实现见 `ToposHost.resumeQueued`。
   */
  resumeQueued(sessionId: string, input: QueuedInput): Promise<unknown>;
}

/**
 * **这条会话此刻挂着一轮没结束的运行吗。**
 *
 * `needs-input` 与 `running` 同档，而它是最容易漏掉的那一档：它的意思是
 * **「还在跑，但在等你」**——`parkInput` / `parkPermission` 把运行挂在宿主这儿，
 * 预算没还、收尾没跑、`abort` 还绑着。而**全仓没有一处把它设回 `running`**（只有
 * 收尾那句 `idle` 会再动它），所以一次运行只要弹过一次审批卡，此后整轮里它的相位
 * 就一直停在这一档。
 *
 * 判据此前只认字面量 `running`，于是审批答完之后用户发的每一句都被判成「可以直接
 * 跑」，一路走到 driver——**同一条会话上并发两轮**，而会话日志、上下文与写锁全都
 * 假定不会发生这件事（`claimQueued` 的「派发中」那一整套防的正是它，这条路从旁边
 * 绕了过去）。
 *
 * `queued` 不进这一档：它要么队里压着东西、要么正派发中，两种都由 `hasBacklog`
 * 认得出来；而「相位是 `queued` 队列却空了」是一种已知的收尾残留（见
 * {@link pumpQueuedSessions} 的 `empty` 一档），那时确实没有运行挂着，新来的一句
 * 直接跑才是对的。
 *
 * 界面那一侧有一个**同名但刻意不同**的判据（`topos-app` 的 `run-phase.ts`）：那份多一档
 * `queued`，因为它答的是「圆钮该不该显示成停止」；这一份答的是「有没有一轮挂在宿主
 * 这儿」。看见名字一样就把两边「对齐」，会把上面那段理由抹掉。
 */
function runInFlight(phase: SessionPhase): boolean {
  return phase === 'running' || phase === 'needs-input';
}

/**
 * 这一句现在跑不了吗？跑不了就压进队里，并回答"压进去了没有"。
 *
 * **两种排队，两条出队的路**，判据都在这一处：
 *
 *  - **这条会话自己正跑着**——相位不动（它已经是 `running` 或 `needs-input`，说
 *    "排队中"反而更糊涂），下一轮由它自己的收尾接着跑。
 *  - **它前面还有话没跑**——队里压着的，或者已经交出去、还没落到 driver 的那一句
 *    （`hasBacklog`）。少了这一条判据就是**插队**：放行已经发生、运行还没落成
 *    `running` 的那段窗口里，相位仍是 `queued` 且预算未满，于是新发的这一句会被
 *    判成"可以直接跑"，抢在更早那句前面执行——两句乱序，而屏幕上没有一处说得出为什么。
 *  - **预算被别人占满了**——相位记 `queued`，由 {@link pumpQueuedSessions} 放行。
 *
 * 三者都把**整份提交**存下来（`QueuedInput`），而不只是那句话：后两条路上没有
 * "上一轮"可以照抄。
 */
export function enqueueIfBusy(
  host: RunQueueHost,
  sessionId: string,
  phase: SessionPhase,
  input: QueuedInput,
): boolean {
  const running = runInFlight(phase);
  const backlog = host.sessions.hasBacklog(sessionId);
  if (!running && !backlog && !host.runBudget.full) {
    return false;
  }
  host.sessions.enqueue(sessionId, input);
  host.emitQueue(sessionId);
  // 正跑着的那条相位不动；其余的落 `queued`，**已经是了就不重复播一遍**。
  if (!running && phase !== 'queued') {
    host.emitStatus(sessionId, 'queued');
  }
  return true;
}

/**
 * 从队里放行的那一句，**走到这一步时预算还容得下它吗**。
 *
 * 泵派发之前刚查过一次，但 `dispatchInput` 前面还隔着模型解析与会话接管两次
 * `await`——那段时间里别的会话可能已经把格子占满了。容不下就**原样放回
 * 队首**：它本来就排在最前面，塞回队尾会让用户的两句话调个个儿。
 *
 * 相位不动：它此刻已经是 `queued`（泵只从 `queued` 的会话里认领），再播一遍
 * 只是噪音。
 */
export function requeueIfFull(host: RunQueueHost, sessionId: string, input: QueuedInput): boolean {
  if (!host.runBudget.full) {
    return false;
  }
  host.sessions.requeueFront(sessionId, input);
  // **最容易漏的一处**：项从队列里消失过一瞬又回来了，界面那份得跟着回去。
  host.emitQueue(sessionId);
  return true;
}

/**
 * 预算腾出来了：**放行一条排队的会话**。
 *
 * ## 一次只放一条
 *
 * 一格对一条。每次预算释放只多出一个可用位置，本函数因此只认领一条；真正进入异步
 * 准备前，宿主会立即为它取得预算预留。
 *
 * **但「一对一」只是本函数自己的纪律，不是并发上限的最终保证**：调用点共三处
 * （预算的 `onRelease`、{@link dispatchClaimed} 落地后的补泵、{@link drainAfterRun}），
 * 而**新的是最后那一个从此也挂在正常收场上**——于是它与同一次收尾里的 `release()`
 * 落在同一拍，一次收场可能引出两轮泵。
 * 真正兜住上限的是 `dispatchInput` 的原子预算预留：预留发生在治理审计之前，后到的
 * 派发会看到包含预留的占用数并被原样放回队首。driver 的 `acquire()` 只把预留转成
 * 运行占位，不再依赖两段代码之间没有异步让步点。
 *
 * ## 只认 `queued`，不碰 `running`
 *
 * 一条正跑着的会话队列里也可能压着话（用户连发两句），但那一句归它自己的收尾去取。
 * 此刻把它拉起来就是同一条会话上两轮并发，而会话日志、上下文与写锁都假定
 * 一条会话一次只跑一轮。
 *
 * ## 相位不足以去重，所以还有「派发中」
 *
 * 派发是「出队 + 交给 `submit`」，而 `submit` 要跨好几个 `await` 才走到 driver，
 * 相位也是到那时才落成 `running`。**在这段窗口里相位仍是 `queued`**——于是下一次
 * 「腾出一格」的通知会把同一条会话再放行一次（缺省上限 4，两条运行同拍收场是常态）。
 * `claimQueued` 因此在出队的同一次同步调用里把这条会话标成派发中，本函数据它跳过。
 */
export function pumpQueuedSessions(host: RunQueueHost): void {
  if (host.runBudget.full) {
    return;
  }
  for (const session of host.sessions.list()) {
    if (session.phase !== 'queued') {
      continue;
    }
    const claim = host.sessions.claimQueued(session.sessionId);
    if (claim.kind === 'dispatching') {
      // 已经有一条在飞：这一格留给别人，或者留给它落地之后的下一次泵。
      continue;
    }
    if (claim.kind === 'editing') {
      continue;
    }
    if (claim.kind === 'empty') {
      /*
       * 相位是 `queued`、队列却空了。这不是故障：`cancelQueuedInput` 清过它，
       * 而那一处也会把相位落回去——这里只是把没落成的那一次补上。
       *
       * **带中止标记**，理由与那一处一字不差：这是用户撤下来的，不是跑完的。
       */
      host.emitStatus(session.sessionId, 'idle', undefined, true);
      continue;
    }
    // 认领即出队：界面上那一项该消失了（它随后会以用户气泡的形式出现在对话流里）。
    host.emitQueue(session.sessionId);
    dispatchClaimed(host, session.sessionId, claim.input);
    return;
  }
}

/**
 * 把认领到的那一句真的交出去。
 *
 * **收尾里那次再泵不是可选的**：`submit` 在走到 driver 之前就抛时（模型档案被删、
 * 工作区被移走、会话锁被别人握着），预算**一格都没被占**，也就不会有人 `release()`
 * ——而 `release()` 是唯一的泵。少了这一次，其余排队的会话就此永远等下去，正是这一
 * 整块要修的那个现象，只不过换了个入口进来。
 */
function dispatchClaimed(host: RunQueueHost, sessionId: string, input: QueuedInput): void {
  /*
   * **参数从队列里来，不从"上一轮"来**（理由写在 `QueuedInput` 上）：放行它的是
   * 宿主，而宿主手上没有上一轮那份提交。
   *
   * 失败落在这条会话自己身上：这是一条 fire-and-forget 的调用链（没有人在等它的
   * 返回值），抛出去就是一个无人处理的 rejection，而 Node 22 对它的反应是把整个
   * 服务干掉。
   */
  void host
    .resumeQueued(sessionId, input)
    .catch((error: unknown) => {
      if (
        isHostError(error) &&
        ['IMAGE_INPUT_UNAVAILABLE', 'IMAGE_ATTACHMENT_INVALID'].includes(error.code)
      ) {
        host.sessions.requeueFront(sessionId, input);
        host.emitQueue(sessionId);
      }
      host.emitStatus(sessionId, 'error', error instanceof Error ? error.message : String(error));
    })
    .finally(() => {
      host.sessions.releaseDispatch(sessionId, input.id);
      pumpQueuedSessions(host);
    });
}

/**
 * 用户按了停止，而这条会话**还没轮到它跑**：把它从队里撤下来。
 *
 * 回答"撤掉了没有"，调用方据此决定还要不要去掐一次运行——两件事不互斥（会话可以
 * 正跑着一轮、队里还压着下一句），因此这里**只管队列这一半**。
 *
 * 相位落回 `idle` 而不是 `error`：用户自己按的停止不是故障，界面对这一种是静默的
 * （`USER_STOP_REASON` 那条规矩）。不落相位的话，队列空了而相位还停在「排队中」，
 * 屏幕上那条任务永远转着一个不会到来的圈。
 */
export function cancelQueuedInput(host: RunQueueHost, sessionId: string): boolean {
  const cleared = host.sessions.clearQueue(sessionId);
  if (!cleared) {
    return false;
  }
  host.emitQueue(sessionId);
  if (host.sessions.get(sessionId)?.phase === 'queued') {
    /*
     * **这一跳必须带中止标记。**
     *
     * 它是 `queued → idle`，而桌面壳的通知分类器把 `queued` 算作"活动中"
     * （`background_notifications.rs` 的 `active`）：没有标记时，一条**还在排队、
     * 一句话都没跑过**的会话被用户按停止，弹出来的是「任务已完成」。这与把中止
     * 报成「任务失败」是同一类假话，只是换了个方向。
     */
    host.emitStatus(sessionId, 'idle', undefined, true);
  }
  return true;
}

/**
 * **这一轮不再继续了，而队里还压着话**：把那些话交回给泵。
 *
 * 两个调用点，同一件事：一轮**正常收场**（run driver 的 `finally`），和一轮
 * **根本没起来**（`dispatchInput` 里 driver 抛了）。
 *
 * ## 收尾那一处为什么不能自己 `dequeue` 了交给 `submit`
 *
 * 它从前就是那么写的，而那是错的：`submit` 要过排队闸，队里只要**还剩第二项**，
 * 刚出队这一句就满足 `hasBacklog`，被 `push` 回**队尾**、相位落 `queued`——
 * 用户的两句话就此调了个个儿。而且此刻没有人再来泵：唯一的常规触发
 * `runBudget.release()` 在收尾里排在出队**之前**，那一刻相位还是 `running`，
 * {@link pumpQueuedSessions} 直接跳过这条会话。屏幕上是「一直排队中」，
 * 而只压着一句时队列取空、`hasBacklog` 为假，一切正常——这正是它藏了这么久的原因。
 *
 * 顺带的第二笔**是为了将来，不是已经掉了字段**：那条路把整份 `QueuedInput` 拆成
 * 位置参数再喂回 `submit`，今天四个字段一个不少，但往 `QueuedInput` 上加一个新字段
 * 时它会**静默**漏掉。走泵是整份认领（`claimQueued`），不存在这种漏法。
 *
 * ## 为什么是「交给泵」而不是「直接跑」
 *
 * 预算此刻的状况只有泵说得清（这一轮的那一格刚还，别的会话可能正等着），
 * "该轮到谁"本来就是它的判断；而 `claimQueued` 的「派发中」去重也只长在那条路上。
 *
 * 相位先落回 `queued`：泵只认这一档。少了这一步那些话会**搁浅**——两个出队点这时
 * 都够不着（收尾属于一次已经结束的运行，不会再执行；泵不认 `idle`）。
 *
 * **这带来一处用户看得见的变化**：连发的两句之间会多播一次 `queued`，相位序列从
 * `running → idle → running` 变成 `running → idle → queued → running`，界面上是
 * 两句之间闪一下「排队中」。它是诚实的——那一刻这句话确实在等派发——**不要**把它
 * 当成多余的噪音删掉：删了泵就不认领，缺陷当场复活（`queued-drain.test.ts` 会红）。
 *
 * 真实形态：用户发第一句，装配阶段（打开工作区、装能力块、探沙箱）耗时可观，他在
 * 这期间又发了第二句（相位是 `running`，于是入队），随后装配抛错。第二句就此留在
 * 队里没人管，而它会在这条会话**下一轮成功运行收场时**突然冒出来跑一遍——用户那时
 * 早就忘了自己说过那句话。
 */
export function drainAfterRun(host: RunQueueHost, sessionId: string): void {
  if (!host.sessions.hasBacklog(sessionId)) {
    return;
  }
  host.emitStatus(sessionId, 'queued');
  pumpQueuedSessions(host);
}

/**
 * 「立即执行」掐掉上一轮时给出的原因。
 *
 * **不能用 `USER_STOP_REASON`**：那一种界面是静默的（用户自己按的停止，他知道自己
 * 停了什么）；这一次中止是他点别处的**副作用**，必须说出口。
 *
 * 措辞是**名词性**的，因为它会被填进「运行已中止，中止来源：__」那个模板
 * （`notice-fields.ts`）——写成句子会得到「中止……中止」这种主谓错位的东西。
 */
export const PROMOTE_STOP_REASON = '您在排队列表中选择的优先执行操作';

/**
 * 队列那三条变更的回执。
 *
 * **失败必须说得出是哪一种**：「刚被放行」与「根本没有这个 id」在队列里都表现为
 * 找不到，但对用户是完全不同的两句话——前者是"晚了一步"，后者是"你点的东西不存在"。
 * 静默返回成功则是最坏的一种：用户以为改到了，屏幕上跑的却是改之前那句。
 */
export type QueueChange =
  | { readonly ok: true; readonly aborted?: boolean }
  | {
      readonly ok: false;
      readonly reason: 'not-found' | 'already-dispatched' | 'preapproved' | 'another-item-editing';
    };

/** 这一项此刻在哪儿。 */
function locate(host: RunQueueHost, sessionId: string, id: string): QueueChange {
  if (host.sessions.queueOf(sessionId).some((item) => item.id === id)) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: host.sessions.dispatchingIdOf(sessionId) === id ? 'already-dispatched' : 'not-found',
  };
}

/** 照给定顺序重排，并把新快照发出去。 */
export function reorderQueue(host: RunQueueHost, sessionId: string, ids: readonly string[]): void {
  host.sessions.reorderQueue(sessionId, ids);
  host.emitQueue(sessionId);
}

/**
 * 撤掉一项。
 *
 * **撤到一项不剩时相位要落回 `idle`**——这半条是从 {@link cancelQueuedInput} 抄来的，
 * 少了它队列空了而相位还停在「排队中」，屏幕上那条任务永远转着一个不会到来的圈。
 */
export function removeQueued(host: RunQueueHost, sessionId: string, id: string): QueueChange {
  const found = locate(host, sessionId, id);
  if (!found.ok) {
    return found;
  }
  host.sessions.removeQueued(sessionId, id);
  host.emitQueue(sessionId);
  if (!host.sessions.hasBacklog(sessionId) && host.sessions.get(sessionId)?.phase === 'queued') {
    // 用户把最后一项排队的话删掉了：同样是撤下来的，不是跑完的。
    host.emitStatus(sessionId, 'idle', undefined, true);
  }
  return { ok: true };
}

/**
 * 改一项的文本，位置不动。
 *
 * **带着 `preapproval` 的那一项一律拒绝**：那一格是受信能力带来的无人值守授权。
 * 允许改文本而留着它，等于让人把任意
 * 一句话塞进一次已经获批的无人值守运行里。
 */
export function updateQueued(
  host: RunQueueHost,
  sessionId: string,
  id: string,
  text: string,
  images?: InputImages,
  expected?: QueuedInput,
): QueueChange {
  const found = locate(host, sessionId, id);
  if (!found.ok) {
    return found;
  }
  const item = host.sessions.queueOf(sessionId).find((one) => one.id === id);
  if (expected !== undefined && item !== expected) {
    return { ok: false, reason: 'already-dispatched' };
  }
  if (item?.preapproval !== undefined) {
    return { ok: false, reason: 'preapproved' };
  }
  host.sessions.updateQueued(sessionId, id, text, images);
  host.sessions.endQueuedEdit(sessionId, id);
  host.emitQueue(sessionId);
  if (
    host.sessions.get(sessionId)?.phase === 'error' &&
    (images !== undefined || hasInputImages(item ?? {}))
  ) {
    host.emitStatus(sessionId, 'queued');
  }
  pumpQueuedSessions(host);
  return { ok: true };
}

/** 在主输入框中开始编辑；原项仍留在队列，认领时会自动后移。 */
export function beginQueuedEdit(host: RunQueueHost, sessionId: string, id: string): QueueChange {
  const found = locate(host, sessionId, id);
  if (!found.ok) {
    return found;
  }
  const item = host.sessions.queueOf(sessionId).find((one) => one.id === id);
  if (item?.preapproval !== undefined) {
    return { ok: false, reason: 'preapproved' };
  }
  return host.sessions.beginQueuedEdit(sessionId, id)
    ? { ok: true }
    : { ok: false, reason: 'another-item-editing' };
}

/** 放弃编辑，解除认领保护并继续队列泵。 */
export function cancelQueuedEdit(host: RunQueueHost, sessionId: string, id: string): QueueChange {
  const found = locate(host, sessionId, id);
  if (!found.ok) {
    return found;
  }
  host.sessions.endQueuedEdit(sessionId, id);
  pumpQueuedSessions(host);
  return { ok: true };
}

/**
 * **立即执行**：把这一项提到队首，并掐掉当前那一轮，让收尾把它接上。
 *
 * 不清队列（那是按停止的语义），因此走 {@link RunQueueHost.abortCurrentRun} 而不是
 * `interruptSession`。掐完之后不必自己放行：收尾的 `drainAfterRun` 会把队首交给泵。
 *
 * `aborted` 回答的是**有没有真掐到一轮**。判据取相位而不是"有没有 abort 回调"——
 * 那个回调只写不删，上一轮留下的那个会让一次空操作看起来像成功。当前这一轮还在装配
 * （`bindAbort` 之前）或这条会话整个在排队时，`aborted` 就是 `false`，界面据此如实说
 * 「当前这一轮尚未开始，已把它排到队首」，而不是假装掐掉了什么。
 */
export function promoteQueued(host: RunQueueHost, sessionId: string, id: string): QueueChange {
  const found = locate(host, sessionId, id);
  if (!found.ok) {
    return found;
  }
  reorderQueue(host, sessionId, [id]);
  const phase = host.sessions.get(sessionId)?.phase ?? 'idle';
  const live = runInFlight(phase);
  if (live) {
    host.abortCurrentRun(sessionId, PROMOTE_STOP_REASON);
  } else if (phase === 'error' && hasInputImages(host.sessions.queueOf(sessionId)[0] ?? {})) {
    host.emitStatus(sessionId, 'queued');
    pumpQueuedSessions(host);
  }
  return { ok: true, aborted: live };
}
