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
import type { AutomationPreapproval } from '@topos/core';
import type { QueuedInput, SandboxOption, SessionPhase } from './types.js';

/**
 * 本模块要用到的宿主那几件事。**收窄到四样**，与 `ScheduleLoopStore` 同一条规矩：
 * 多出来的每一个方法都会变成用例里那份替身不得不实现、却根本不碰的东西。
 */
export interface RunQueueHost {
  readonly runBudget: Pick<RunBudget, 'full'>;
  readonly sessions: Pick<SessionTable, 'list' | 'enqueue' | 'dequeue' | 'clearQueue' | 'get'>;
  emitStatus(sessionId: string, phase: SessionPhase, reason?: string): void;
  submit(
    sessionId: string,
    text: string,
    sandboxMode: SandboxOption,
    modelProfileId?: string,
    preapproval?: AutomationPreapproval,
  ): Promise<unknown>;
}

/**
 * 这一句现在跑不了吗？跑不了就压进队里，并回答"压进去了没有"。
 *
 * **两种排队，两条出队的路**，判据都在这一处：
 *
 *  - **这条会话自己正跑着**——相位不动（它已经是 `running`，说"排队中"反而更糊涂），
 *    下一轮由它自己的收尾接着跑。
 *  - **预算被别人占满了**——相位记 `queued`，由 {@link pumpQueuedSessions} 放行。
 *
 * 两者都把**整份提交**存下来（`QueuedInput`），而不只是那句话：第二条路上没有
 * "上一轮"可以照抄。
 */
export function enqueueIfBusy(
  host: RunQueueHost,
  sessionId: string,
  phase: SessionPhase,
  input: QueuedInput,
): boolean {
  const busy = phase === 'running';
  if (!busy && !host.runBudget.full) {
    return false;
  }
  host.sessions.enqueue(sessionId, input);
  if (!busy) {
    host.emitStatus(sessionId, 'queued');
  }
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
 */
export function pumpQueuedSessions(host: RunQueueHost): void {
  if (host.runBudget.full) {
    return;
  }
  for (const session of host.sessions.list()) {
    if (session.phase !== 'queued') {
      continue;
    }
    const next = host.sessions.dequeue(session.sessionId);
    if (next === undefined) {
      /*
       * 相位是 `queued`、队列却空了。这不是故障：`cancelQueuedInput` 清过它，
       * 而那一处也会把相位落回去——这里只是把没落成的那一次补上。
       */
      host.emitStatus(session.sessionId, 'idle');
      continue;
    }
    /*
     * **参数从队列里来，不从"上一轮"来**（理由写在 `QueuedInput` 上）：放行它的是
     * 宿主，而宿主手上没有上一轮那份提交。
     *
     * 失败落在这条会话自己身上：这是一条 fire-and-forget 的调用链（没有人在等它的
     * 返回值），`submit` 会因为模型档案没了、工作区没了而抛，抛出去就是一个无人
     * 处理的 rejection，而 Node 22 对它的反应是把整个服务干掉。
     */
    void host
      .submit(session.sessionId, next.text, next.sandboxMode, next.modelProfileId, next.preapproval)
      .catch((error: unknown) => {
        host.emitStatus(
          session.sessionId,
          'error',
          error instanceof Error ? error.message : String(error),
        );
      });
    return;
  }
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
