/**
 * 后台作业：`assignee.kind === 'job'` 的工作项跑起来之后的那一半。
 *
 * design 的阶段顺序把它排在子代理**之前**，理由写在路线图里：没有作业的生命周期管理
 * 就做子代理，会做出无法枚举、无法取消、崩溃即丢失的僵尸进程。因此本模块的四件事
 * 一件都不能少——**起得来、数得清、杀得掉、死了有交代**。
 *
 * 四条边界：
 *
 *  1. **经 `subprocess` 接缝起进程**，本模块不认识 `node:child_process`。
 *  2. **输出走 P4 的溢出路径**，不另造一条：一次 `yes` 的输出该被挡在上下文外面，
 *     这件事与它是工具输出还是作业输出无关。
 *  3. **完成默认静默**。作业跑完就弹一条通知，等于让后台任务有权打断前台推进；
 *     模型在下一次注入工作项视图时看到它，那个时机是它自己选的。
 *  4. **不收运行时实例标识**。"谁在跑这一项"由 `claim.ts` 在**进入进行中**那一刻盖到
 *     工作项上；本模块按设计不认识存储，本来就写不了它。`JobManagerOptions` 从前有一个
 *     必填的 `lifecycleId`，收下之后**一次都没读过**（它是给搬走前的 `orphanJobsOf` 留的），
 *     已摘。作业项照样带得出持有者，证据在 `test/claim.test.ts`。
 */
import type { BlobStore } from '@topos/core';
import { spillText } from '@topos/core';
import type { ProcessRunner } from '@topos/core';

import type { WorkId, WorkItem } from './types.js';
import { sameWorkAssignee } from './work-assignee.js';

/** 作业输出进上下文的字符上限。与工具输出同一个量级，理由见 `context/spill-policy.ts`。 */
export const DEFAULT_JOB_OUTPUT_LIMIT = 30_000;

/** 作业跑完之后该把工作项改成什么样。 */
export interface JobOutcome {
  readonly workId: WorkId;
  readonly status: 'done' | 'failed' | 'cancelled';
  /** 进上下文的正文（已按上限截断）。 */
  readonly output: string;
  /** 完整输出的定位符；未超阈时没有。 */
  readonly locator?: string | undefined;
  readonly exitCode?: number | null | undefined;
  /** 失败原因。**成功时没有这个字段**，不要用空串占位。 */
  readonly reason?: string | undefined;
}

export interface RunningJob {
  readonly workId: WorkId;
  readonly command: string;
  readonly startedAt: number;
}

export interface JobManagerOptions {
  readonly runner: ProcessRunner;
  readonly blobs: BlobStore;
  /** 作业的工作目录。**取工作区根**，与沙箱边界同一份事实。 */
  readonly cwd: string;
  /**
   * 子进程的**完整**环境变量表。不隐式继承宿主——合并等于把宿主的一切（含凭证）
   * 交给后台进程，而这条泄漏路径不会有任何测试变红。
   */
  readonly env: Readonly<Record<string, string>>;
  /**
   * shell 的 argv 前缀。**必填、无缺省**（`topos-windows-runnable` D-W1）。
   *
   * 这里曾经缺省 `['/bin/sh','-c']`，而 `Bash` 工具那边缺省 `['/bin/bash','-c']`：
   * 同一台机器上，模型前台跑的命令与它挂到后台的同一条命令由**两个不同的壳**解释，
   * 而这件事没有任何地方会报错——差异只在 `[[ ]]`、数组这类写法上现形，
   * 且是在后台作业的日志里。Windows 上更直接：两个缺省指的都是不存在的文件。
   *
   * 解析归宿主（`resolveAgentShell`），装配点把同一份结果喂给两边。
   */
  readonly shell: readonly string[];
  readonly timeoutMs?: number | undefined;
  readonly outputLimit?: number | undefined;
  /** 作业收场时的回调：同时交回结局与启动时原 attempt。**由装配点提供**。 */
  readonly onFinished: (outcome: JobOutcome, attempt: WorkItem) => void | Promise<void>;
  readonly now?: (() => number) | undefined;
}

export interface JobManager {
  /** 起一个作业。**同一个工作项重复起会被拒**——两个进程写同一条项的结局是竞态。 */
  start(item: WorkItem): RunningJob;
  /** 现在有哪些作业在跑。 */
  list(): readonly RunningJob[];
  /** 该标识下在飞的作业是否仍属于同一运行时持有者与完整指派。 */
  isRunning(item: WorkItem): boolean;
  /** 取消。返回是否真的有这么一个作业在跑。 */
  cancel(item: WorkItem): boolean;
  /** 全部取消（运行收尾、进程退出时用）。 */
  cancelAll(): void;
  /** 中止全部作业并等待每条进程结局与 onFinished 写回完成；重复调用返回同一 Promise。 */
  close(): Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 30 * 60_000;

interface Entry {
  readonly job: RunningJob;
  readonly item: WorkItem;
  readonly controller: AbortController;
  cancelled: boolean;
  completion?: Promise<void>;
}

function entryFor(job: RunningJob, item: WorkItem): Entry {
  return {
    job,
    item: structuredClone(item),
    controller: new AbortController(),
    cancelled: false,
  };
}

function sameJobAttempt(left: WorkItem, right: WorkItem): boolean {
  return (
    left.id === right.id &&
    left.lifecycleId === right.lifecycleId &&
    left.attempt === right.attempt &&
    sameWorkAssignee(left.assignee, right.assignee)
  );
}

function ownsRunningJob(running: ReadonlyMap<WorkId, Entry>, item: WorkItem): boolean {
  const entry = running.get(item.id);
  return entry !== undefined && sameJobAttempt(entry.item, item);
}

function cancelEntry(entry: Entry): void {
  // 先置标志再中止：结局回调据它把 `failed` 与 `cancelled` 分开，
  // 顺序反了会撞上"进程已经死了但标志还没置"的窗口。
  entry.cancelled = true;
  entry.controller.abort();
}

/**
 * 从一次进程结局推出作业结局。
 *
 * **`cancelled` 与 `failed` 必须分开**：被用户叫停不是一次失败，把它记成失败会让
 * 后续的重试策略、失败预算、以及人看日志时的判断全部建立在一个假事实上。
 */
function statusOf(cancelled: boolean, exitCode: number | null): JobOutcome['status'] {
  if (cancelled) {
    return 'cancelled';
  }
  return exitCode === 0 ? 'done' : 'failed';
}

function reasonOf(
  cancelled: boolean,
  result: { exitCode: number | null; timedOut: boolean; spawnError?: string | undefined },
): string | undefined {
  if (cancelled) {
    return '已取消';
  }
  if (result.spawnError !== undefined) {
    return `作业没能启动：${result.spawnError}`;
  }
  if (result.timedOut) {
    return '作业超时，已被收走';
  }
  return result.exitCode === 0 ? undefined : `作业以退出码 ${String(result.exitCode)} 结束`;
}

export function createJobManager(options: JobManagerOptions): JobManager {
  const running = new Map<WorkId, Entry>();
  const now = options.now ?? ((): number => Date.now());
  const limit = options.outputLimit ?? DEFAULT_JOB_OUTPUT_LIMIT;
  let closed = false;
  let closing: Promise<void> | undefined;

  async function settle(entry: Entry, body: string, exitCode: number | null, reason?: string) {
    const spilled = await spillText(options.blobs, body, { limit }).catch(() => undefined);
    const status = statusOf(entry.cancelled, exitCode);
    const outcome: JobOutcome = {
      workId: entry.job.workId,
      status,
      output: spilled?.preview ?? body.slice(0, limit),
      ...(spilled?.truncated === true ? { locator: spilled.locator } : {}),
      exitCode,
      ...(reason === undefined ? {} : { reason }),
    };
    await options.onFinished(outcome, entry.item);
  }

  const cancel = (item: WorkItem): boolean => {
    const entry = running.get(item.id);
    if (entry === undefined || !sameJobAttempt(entry.item, item)) {
      return false;
    }
    cancelEntry(entry);
    return true;
  };

  return Object.freeze({
    start(item: WorkItem): RunningJob {
      if (closed) {
        throw new Error('作业运行作用域已经关闭。');
      }
      if (item.assignee.kind !== 'job') {
        throw new TypeError(`工作项 ${item.id} 的执行者不是作业，起不了。`);
      }
      if (running.has(item.id)) {
        throw new TypeError(
          `工作项 ${item.id} 已经有一个作业在跑；重复启动会让两个进程争同一条结局。`,
        );
      }

      // 先把命令取出来：闭包里再取，类型收窄早就丢了，只能补一个永远走不到的分支。
      const command = item.assignee.command;
      const job: RunningJob = { workId: item.id, command, startedAt: now() };
      const entry = entryFor(job, item);
      running.set(item.id, entry);

      // **不 await**：起作业这件事本身要立刻返回，否则"后台"二字不成立。
      entry.completion = (async () => {
        try {
          const result = await options.runner.run({
            argv: [...options.shell, command],
            cwd: options.cwd,
            env: options.env,
            timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
            signal: entry.controller.signal,
          });
          const body = [result.stdout, result.stderr].filter((part) => part !== '').join('\n');
          await settle(entry, body, result.exitCode, reasonOf(entry.cancelled, result));
        } catch (error) {
          // 端口本身炸了（而不是命令失败）。**仍然要给工作项一个交代**：
          // 不给的话那一项会永远停在进行中，而进程早就没了——僵尸正是这么来的。
          await settle(
            entry,
            '',
            null,
            `作业运行器异常：${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          running.delete(item.id);
        }
      })();

      return job;
    },

    list(): readonly RunningJob[] {
      return [...running.values()].map((entry) => entry.job);
    },

    isRunning: (item: WorkItem): boolean => ownsRunningJob(running, item),

    cancel,

    cancelAll(): void {
      for (const entry of running.values()) {
        cancelEntry(entry);
      }
    },

    close(): Promise<void> {
      closing ??= (async () => {
        closed = true;
        for (const entry of running.values()) {
          cancelEntry(entry);
        }
        const results = await Promise.allSettled(
          [...running.values()].flatMap((entry) =>
            entry.completion === undefined ? [] : [entry.completion],
          ),
        );
        const errors = results.flatMap((result) =>
          result.status === 'rejected' ? [result.reason] : [],
        );
        if (errors.length > 0) {
          throw new AggregateError(errors, `作业运行作用域有 ${errors.length} 项未能收场。`);
        }
      })();
      return closing;
    },
  });
}
