/**
 * 定时任务**跑完之后**那一条记录：成了还是没成。
 *
 * 在这份文件之前，运行记录最多停在 `claimed`（"已提交"）——`succeeded` 这一档
 * 在生产路径上**零写入者**。于是「运行记录」那一页永远只显示"已交付"，
 * 一条每天九点、连着一周每次都失败的任务，在界面上与一条每次都成功的任务长得
 * 一模一样。无人值守的场景里这正是最贵的那种错：屏幕上写着跑过了。
 *
 * ## 一、完成的信号取 `status` 信封，不另造一个
 *
 * `run-driver.ts` 收尾那一句是 `host.emitStatus(sessionId, 'idle', failure)`，
 * 而 `failure` 有没有值就是"成了没成"。这是**产线本来就有**的那个信号，本模块只是
 * 订阅它。另造一个"运行结束"事件的备选被否掉：两个信号迟早对不上，而对不上的时候
 * 没有任何一处会报错。
 *
 * ## 二、必须**先看到 `running`** 才认那个 `idle`
 *
 * `createSession()` 自己会发一条 `idle`（`host.ts` 里那句 `emitStatus(id, 'idle')`），
 * 它排在提交之前。不设这道闸的话，每一次交付都会在真正跑起来之前就被记成"已完成"
 * ——一条永远不会失败、也永远不反映真相的记录。
 *
 * 于是状态机是两级的：`expect()` 之后先等 `running`（或 `queued` 之后的 `running`），
 * 见到了才把这条会话标成"跑起来了"；此后的第一个 `idle` 才是结局。
 * `needs-input` 不动状态——它是"跑到一半在等人答话"，既没成也没败。
 *
 * ## 三、任务快照取**交付那一刻**的，不在结局时重读
 *
 * `appendRun` 会把 `task` 整份存进记录，而 tasks §7.2 要求"改任务定义后历史运行记录
 * 不被追溯改写"。结局时重新 `readTask()` 的话，用户在任务跑着的时候改了名字，
 * 落下来的这条结局记录带的就是**新**定义——同一个窗口上 `claimed` 与 `succeeded`
 * 两条记录里的任务定义对不上，而没有任何一处说得出为什么。
 *
 * 所以 `expect()` 收下的那份快照一直留到结局写完为止。代价是一份对象在内存里多待
 * 一次运行的时间，换来的是两条记录讲同一个故事。
 *
 * ## 三之二、盯着的那些**有保质期**
 *
 * 上一条的代价原本是无界的：一条既不到 `idle` 也不到 `error` 的会话（相位卡在
 * `needs-input` 上等一个永远不会来的答复、结局那一帧丢了、会话被别的路径接管），
 * 会**永久**占着一份完整的任务快照（含 `prompt`）。后台服务是长跑进程，这是一条
 * 只涨不落的账。
 *
 * 于是超过 {@link DEFAULT_OUTCOME_TTL_MS} 还没等到结局的就不再盯了。**过期不补记录**
 * ——那正是下面第四条：这个进程真的不知道那次运行跑成没跑成，编一条是更坏的选择。
 * 过期这件事本身走 `onError` 留一条痕，否则它是一次静默的放弃。
 *
 * ## 四、认不到结局的那些**不留假记录**
 *
 * 进程在运行跑完之前退出（关机、`SIGKILL`、崩溃），这条会话的结局就永远不会到——
 * 内存里那张表跟着进程一起没了，盘上停在 `claimed`。**这是诚实的**：那次运行确实
 * 交付了，而它跑成没跑成这个进程真的不知道。补一条"失败"是在编，补一条"成功"更糟。
 */
import type { AutomationRunInput, AutomationTask } from '../types.js';

export interface AutomationEnvelope {
  readonly type: string;
  readonly sessionId?: string | undefined;
  readonly phase?: string | undefined;
  readonly reason?: string | undefined;
}

/** 结局要往哪写。**收窄到一个方法**，与 `ScheduleLoopStore` 同一条规矩。 */
export interface RunOutcomeStore {
  appendRun(input: AutomationRunInput): Promise<unknown>;
}

/** 订阅信封的那一头。产线上是 `ToposHost.onEnvelope`。 */
export type EnvelopeSource = (listener: (envelope: AutomationEnvelope) => void) => () => void;

/**
 * 盯一条会话最多盯这么久：**24 小时**。
 *
 * 取得这么长是刻意的：一次真实的运行可以跑很久（长文档、几十轮工具调用、退避重试），
 * 而**误判一次还在跑的运行**的代价是盘上永远停在"已提交"——正是这一整块要修的那个
 * 现象。24 小时之外几乎不可能还是同一次运行，而它把内存那条只涨不落的账封了口。
 */
export const DEFAULT_OUTCOME_TTL_MS = 24 * 60 * 60 * 1_000;

export interface RunOutcomeWatcherOptions {
  readonly subscribe: EnvelopeSource;
  readonly store: RunOutcomeStore;
  readonly onError?: ((error: unknown) => void) | undefined;
  /** 墙钟。**注入**只为用例——固定墙钟 sleep 在本仓不算等待。不给就是 `Date.now`。 */
  readonly now?: (() => number) | undefined;
  /** 盯多久就不盯了。见 {@link DEFAULT_OUTCOME_TTL_MS}。 */
  readonly ttlMs?: number | undefined;
}

export interface RunOutcomeWatcher {
  /** 这条会话是某个窗口的运行，盯着它的结局。 */
  expect(sessionId: string, task: AutomationTask, windowKey: string): void;
  /** 别盯了（交付没成，结局由调用方另记一条）。 */
  forget(sessionId: string): void;
  /** 此刻还在盯着几条。用例据它证明"结局写完就不再占地方"。 */
  readonly pending: number;
  stop(): void;
}

/** 跑成了那一句。 */
const SUCCEEDED_DETAIL = '本次执行已完成。';

/**
 * 没跑成那一句。**把底层那条原因原样带上**——这一层不认识失败的成因
 * （模型端点断了、工具抛了、预算炸了都会走到这里），自己编一句概括只会把唯一
 * 说得清的那句话丢掉。
 */
function failedDetail(reason: string): string {
  return `本次执行未能完成：${reason}`;
}

interface Watched {
  readonly task: AutomationTask;
  readonly windowKey: string;
  /** 从什么时候开始盯的。**过期判据**，见 `DEFAULT_OUTCOME_TTL_MS`。 */
  readonly since: number;
  /** 见到过 `running` 没有。**没见到就不认 `idle`**（文件头第二条）。 */
  started: boolean;
}

/** 盯了太久还没等到结局的那一条：说得出是谁、盯了多久。 */
function expiredNotice(sessionId: string, ttlMs: number): Error {
  return new Error(
    `定时任务的一次运行（会话 ${sessionId}）在 ${String(Math.round(ttlMs / 60_000))} 分钟内` +
      '始终没有给出结束状态，本进程不再等待它的结果。' +
      '该次运行在运行记录里仍停在「已提交」——这是诚实的：它跑成没跑成，本进程确实不知道。',
  );
}

export function startRunOutcomeWatcher(options: RunOutcomeWatcherOptions): RunOutcomeWatcher {
  const watched = new Map<string, Watched>();
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? DEFAULT_OUTCOME_TTL_MS;
  const report = (error: unknown): void => options.onError?.(error);

  /**
   * 把盯过头的那些放掉。
   *
   * **两个落点，一个都不能少，而且都不是定时器**：交付那一刻（`expect()`），
   * 以及每一条状态信封到达的那一刻。多一个定时器就多一个"进程为什么不退出"的候选，
   * 而这块东西全部的语义都不在真实时间上。表本身很小（同时在跑的运行数量级），
   * 每次全扫一遍不构成任何代价。
   *
   * **只挂在 `expect()` 上是不够的**，而且不够的那一档正好是最常见的：一台只有一条
   * 定时任务、而它因 `exhausted` 被写回停用的机器上，`expect()` 此后再不会被调到
   * ——那条等不到结局的会话快照（含整份 `prompt`）会一直留到进程退出，而后台服务
   * 是长跑进程。挂在状态信封上收得住这一档：宿主上只要还有任何一条会话在动，
   * 这张表就会被收一次。
   *
   * **不补记录**（文件头第四条）：这个进程真的不知道那次运行跑成没跑成，
   * 补一条"失败"是在编，补一条"成功"更糟。留痕走 `onError`。
   */
  const prune = (): void => {
    const deadline = now() - ttlMs;
    for (const [sessionId, entry] of [...watched]) {
      if (entry.since <= deadline) {
        watched.delete(sessionId);
        report(expiredNotice(sessionId, ttlMs));
      }
    }
  };

  const settle = (sessionId: string, entry: Watched, reason: string | undefined): void => {
    watched.delete(sessionId);
    const input: AutomationRunInput = {
      task: entry.task,
      windowKey: entry.windowKey,
      status: reason === undefined ? 'succeeded' : 'failed',
      detail: reason === undefined ? SUCCEEDED_DETAIL : failedDetail(reason),
    };
    /*
     * **走 `appendRun` 而不是 `claimRun`**：这个窗口早就被认领过了，幂等那道闸会把
     * 结局挡掉，于是盘上永远停在"已提交"。运行记录是只追加的审计，同一个窗口上
     * 先后两条（`claimed` 然后 `succeeded` / `failed`）正是它该有的样子。
     */
    void Promise.resolve(options.store.appendRun(input)).catch(report);
  };

  const stopSubscription = options.subscribe((envelope) => {
    if (envelope.type !== 'status') {
      return;
    }
    /*
     * **收表排在查表之前。** 一条刚好在这一拍越过保质期的会话，此后就算真来了结局
     * 也不该再被认——盯了 24 小时的那一条与"这次运行"已经没有任何证据说是同一件事。
     * 两处判据一致，比"看它先撞上哪一个"强。
     */
    prune();
    const sessionId = envelope.sessionId;
    if (sessionId === undefined) {
      return;
    }
    const entry = watched.get(sessionId);
    if (entry === undefined) {
      return;
    }
    if (envelope.phase === 'running') {
      entry.started = true;
      return;
    }
    // `needs-input` 与 `queued` 都不是结局：前者跑到一半在等人答话，后者还没轮到。
    if (envelope.phase === 'idle' && entry.started) {
      settle(sessionId, entry, envelope.reason);
      return;
    }
    if (envelope.phase === 'error') {
      settle(sessionId, entry, envelope.reason ?? '运行以错误结束。');
    }
  });

  return {
    expect: (sessionId, task, windowKey) => {
      prune();
      watched.set(sessionId, { task, windowKey, since: now(), started: false });
    },
    forget: (sessionId) => {
      watched.delete(sessionId);
    },
    get pending() {
      return watched.size;
    },
    stop: () => {
      stopSubscription();
      watched.clear();
    },
  };
}
