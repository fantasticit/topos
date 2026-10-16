import { COMMAND_TOOL_NAMES } from '@topos/core/deploy';

export function createRunBudget(limit: number): RunBudget {
  return new RunBudget(limit);
}

export type RunBudgetLease = symbol;

export class RunBudget {
  private readonly running = new Set<RunBudgetLease>();
  private readonly reserved = new Set<RunBudgetLease>();
  /**
   * 「腾出一格了」的订阅方。
   *
   * 这里从前是一组 `waiters` 加一个 `wait()`：**零消费者**，也就是说"预算腾出来之后
   * 该轮到谁"这条路从写下来那天起就没接线。现象是一条被预算挡住的会话永远停在
   * 「排队中」——唯一的出队点在 run driver 的收尾里，而它只看自己那条会话的队列，
   * 别人腾出来的格子它看不见。
   *
   * 换成订阅而不是补上 `wait()` 的调用者，是因为要的语义不是"等一格"（一次性的、
   * 谁先 await 谁拿到），而是"每腾出一格就通知一次"：宿主据此去看**此刻**还有谁在排队，
   * 那份判断只有它做得了。
   */
  private readonly released = new Set<() => void>();

  constructor(readonly limit: number) {}

  get active(): number {
    return this.running.size;
  }

  get full(): boolean {
    return this.running.size + this.reserved.size >= this.limit;
  }

  /** 在异步运行准备之前原子占住一格；返回值是这一轮独有的预算凭证。 */
  reserve(): RunBudgetLease | undefined {
    if (this.full) {
      return undefined;
    }
    const lease = Symbol('run-budget');
    this.reserved.add(lease);
    return lease;
  }

  /** 将指定预留转成运行占位；不给凭证时保留直接占格的既有入口。 */
  acquire(lease?: RunBudgetLease): boolean {
    if (lease !== undefined) {
      if (!this.reserved.delete(lease)) {
        return false;
      }
      this.running.add(lease);
      return true;
    }
    if (this.full) {
      return false;
    }
    this.running.add(Symbol('run-budget'));
    return true;
  }

  /** 准备阶段失败或 driver 未启动时归还本轮预留。 */
  cancelReservation(lease: RunBudgetLease): boolean {
    if (!this.reserved.delete(lease)) {
      return false;
    }
    this.notifyReleased();
    return true;
  }

  /**
   * 每腾出一格叫一次。返回退订句柄，**只退自己那一个**（与 `registry.services` 同规矩）。
   */
  onRelease(listener: () => void): () => void {
    this.released.add(listener);
    return () => {
      this.released.delete(listener);
    };
  }

  /**
   * 还一格。
   *
   * **订阅方各自兜住自己**：这里是 run driver 的收尾路径，一条订阅抛出去会变成
   * 一个无人处理的 rejection，而 Node 22 对它的反应是把整个服务干掉——为了放行
   * 一条排队的会话而杀死进程，恰好是这套东西存在的反面。
   */
  release(lease?: RunBudgetLease): boolean {
    const target = lease ?? this.running.values().next().value;
    if (target === undefined || !this.running.delete(target)) {
      return false;
    }
    this.notifyReleased();
    return true;
  }

  private notifyReleased(): void {
    for (const listener of [...this.released]) {
      try {
        listener();
      } catch (error: unknown) {
        /*
         * 放行下一条**不是**还格子的前提：吞掉它，剩下的订阅照常收到通知。
         *
         * **但不许无声无息。** 这一下失败的后果是"这一格白还了、谁也没被放行"，
         * 而那正是「一直排队中」的形状——不留痕的话，它与"本来就没人在排队"
         * 在任何地方都分不开。`stderr` 是这个进程唯一的痕迹。
         */
        process.stderr.write(`[topos-host] 放行排队的会话时出错：${String(error)}\n`);
      }
    }
  }
}

export function createSubprocessBudget(limit: number): SubprocessBudget {
  return new SubprocessBudget(limit);
}

export class SubprocessBudget {
  private running = 0;

  constructor(readonly limit: number) {}

  get full(): boolean {
    return this.running >= this.limit;
  }

  tryEnter(): boolean {
    if (this.full) {
      return false;
    }
    this.running += 1;
    return true;
  }

  leave(): void {
    this.running = Math.max(0, this.running - 1);
  }
}

/**
 * 并发子进程打满时替工具返回的那条结果。
 *
 * 码仍是 `invalid-input`：码表里只有 `invalid-call` 这一类同时满足「不终止运行」与
 * 「不计失败预算」（`assets-locks.test.ts` 钉着这两条），而那一类的每个码都在说参数；
 * `timeout` 那一档虽说「可重试」，却会计进重试预算、并被诊断归成超时。没有一个现成的码
 * 说得出「没执行、与参数无关、等一等再来」，所以这句话由 `output` 自己说清。
 */
export function quotaToolResult(): {
  readonly ok: false;
  readonly code: 'invalid-input';
  readonly output: string;
} {
  return {
    ok: false,
    code: 'invalid-input',
    output: '并发子进程数已到上限，本次调用未执行。等已有调用结束后重试，参数不需要改。',
  };
}

/**
 * 吃子进程预算的工具。**按集合列名，不与 `'Bash'` 等值比较**——Windows 上命令
 * 工具叫 `PowerShell`（`topos-windows-runnable` D-W1），等值比较会在那台机器上
 * 静默失效，而失效的表现是预算不计数：一堆命令并发起来，没有任何地方会报错。
 */
export const PROCESS_TOOLS = new Set<string>(COMMAND_TOOL_NAMES);
