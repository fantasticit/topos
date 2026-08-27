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
 * **唯一的出队点**在 run driver 的收尾里，而它取的是 `dequeue(自己那条会话)`：
 * 于是一条被**别人**占满预算而排队的会话永远没人来跑它。用户看到的是「任务列表里
 * 一条任务一直显示排队中」，而且**停不掉**——`SessionTable.interrupt` 只调 `abort`，
 * 那个回调是运行真跑起来时才绑的，排队的这条根本没有。两条路都不通，只能重启客户端。
 *
 * `RunBudget` 上原本有一组 `waiters` 与一个 `wait()`，**零消费者**——也就是说这条唤醒
 * 的路从写下来那天起就没接线。现在它换成了 `onRelease`，本模块是它唯一的订阅方。
 */
import type { RunBudget } from './budget.js';
import type { SessionTable } from './session-table.js';
import type { QueuedInput, SessionPhase } from './types.js';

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
    | 'releaseDispatch'
    | 'requeueFront'
    | 'hasBacklog'
    | 'clearQueue'
    | 'get'
  >;
  emitStatus(sessionId: string, phase: SessionPhase, reason?: string): void;
  /**
   * 放行队里那一句。**不是 `submit`**：那一条会再判一次"该不该排队"，而这一句正是
   * 从队列里认领出来的——它自己就是那个 backlog，于是判据必然答"该排"，这条会话
   * 一句话都跑不动。理由与实现见 `ToposHost.resumeQueued`。
   */
  resumeQueued(sessionId: string, input: QueuedInput): Promise<unknown>;
}

/**
 * 这一句现在跑不了吗？跑不了就压进队里，并回答"压进去了没有"。
 *
 * **两种排队，两条出队的路**，判据都在这一处：
 *
 *  - **这条会话自己正跑着**——相位不动（它已经是 `running`，说"排队中"反而更糊涂），
 *    下一轮由它自己的收尾接着跑。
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
  const running = phase === 'running';
  const backlog = host.sessions.hasBacklog(sessionId);
  if (!running && !backlog && !host.runBudget.full) {
    return false;
  }
  host.sessions.enqueue(sessionId, input);
  // 正跑着的那条相位不动；其余的落 `queued`，**已经是了就不重复播一遍**。
  if (!running && phase !== 'queued') {
    host.emitStatus(sessionId, 'queued');
  }
  return true;
}

/**
 * 从队里放行的那一句，**走到这一步时预算还容得下它吗**。
 *
 * 泵派发之前刚查过一次，但 `dispatchInput` 前面还隔着两次 `await`（解析模型档案、
 * 接管盘上的会话）——那段时间里别的会话可能已经把格子占满了。容不下就**原样放回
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
  return true;
}

/**
 * 预算腾出来了：**放行一条排队的会话**。
 *
 * ## 一次只放一条
 *
 * 一格对一条。放第二条的话，它要等到自己 `acquire()` 才真的占住格子，而那一步在
 * driver 内部、隔着几个 `await`——同一拍里连放两条，两条都会看到"还没满"，
 * 并发上限当场失效。释放一格、放行一条，两者因此是一对一的。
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
    if (claim.kind === 'empty') {
      /*
       * 相位是 `queued`、队列却空了。这不是故障：`cancelQueuedInput` 清过它，
       * 而那一处也会把相位落回去——这里只是把没落成的那一次补上。
       */
      host.emitStatus(session.sessionId, 'idle');
      continue;
    }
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
      host.emitStatus(sessionId, 'error', error instanceof Error ? error.message : String(error));
    })
    .finally(() => {
      host.sessions.releaseDispatch(sessionId);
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
  if (host.sessions.get(sessionId)?.phase === 'queued') {
    host.emitStatus(sessionId, 'idle');
  }
  return true;
}

/**
 * **这一轮没能起来，而队里还压着话**：把那些话交回给泵。
 *
 * 少了这一步它们会**搁浅**——两个出队点这时都够不着：driver 的收尾属于一次根本没
 * 起来的运行，不会执行；而泵只认 `queued`，这条会话刚被落成 `idle`。
 *
 * 真实形态：用户发第一句，装配阶段（打开工作区、装能力块、探沙箱）耗时可观，他在
 * 这期间又发了第二句（相位是 `running`，于是入队），随后装配抛错。第二句就此留在
 * 队里没人管，而它会在这条会话**下一轮成功运行收场时**突然冒出来跑一遍——用户那时
 * 早就忘了自己说过那句话。
 *
 * 相位落回 `queued` 而不是直接跑：预算此刻的状况只有泵说得清（这一轮的那一格刚还，
 * 别的会话可能正等着），而"该轮到谁"本来就是它的判断。
 */
export function resumeQueuedAfterFailure(host: RunQueueHost, sessionId: string): void {
  if (!host.sessions.hasBacklog(sessionId)) {
    return;
  }
  host.emitStatus(sessionId, 'queued');
  pumpQueuedSessions(host);
}
