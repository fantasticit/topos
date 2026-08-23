/**
 * 长驻进程的**会话级**注册表：起得来、读得到、查得清、杀得掉。
 *
 * ## 它解决的是哪一个坏掉的东西
 *
 * 命令工具的每一条命令都带墙钟上限，且进程跟着**这一轮**走。用户说「帮我起个开发
 * 服务器」「跑 `pnpm dev` 我看看效果」，结果只能是超时或者进程被收走——不是配置问题，
 * 是结构上没有这条路（`topos-sandbox-consent` 的 Why §3）。
 *
 * ## 生命周期挂在**会话**上，不是运行，也不是工作区
 *
 * 挂运行就是今天这个 bug 本身。挂工作区（关掉会话之后 `pnpm dev` 继续活着）也说得
 * 通，但代价付不起：那条进程此后**没有任何人认得它**——新会话里模型看不到它的 id，
 * 界面上没有它的位置，宿主重启之后连句柄都没了，于是「杀得掉」这条当场不成立。
 * 本仓已经为同一个方向栽过一次：成员此前接的是团长那一次运行的中止信号，用户实测
 * 到的是「派出去的成员全部被杀了」，修法正是把名册挪到会话上
 * （`@topos/plugin-team` 的 `member-registry.ts`）。这里照抄那个形状。
 *
 * **代价说清楚**：用户关掉（归档）会话，他的 `pnpm dev` 会跟着没。换来的是
 * 「起得来的每一条都数得清、杀得掉」——一个数不清的长驻进程比一个被关掉的服务器贵。
 *
 * ## 三条边界
 *
 *  1. **本模块不认识沙箱，也不认识壳。** 交给它的是一份已经包装好的 argv
 *     （`tools/bash.ts` 的 `planLaunch` 的产物）。受限与不受限两条路因此**只有一条
 *     启动代码**——两套必然在超时与输出上限上漂移，而那种漂移没有任何测试会红。
 *  2. **本模块不持有 `ProcessRunner`。** 端口随每一次 `start` 由调用方给：持有一份
 *     的话，「注册表用的那个运行器」与「命令工具用的那个」可能不是同一个，而那正是
 *     沙箱边界失效的一种谁都不会注意到的形态。
 *  3. **输出只留尾巴。** 长驻进程的输出无界，而"全文"根本没有消费者——调用方要的
 *     是"自上次以来的新增"。撞上限时丢**最旧**的那段，并如实报告丢了多少。
 */
import type { ProcessRunRequest, ProcessRunResult, ProcessRunner } from './ports.js';

/**
 * 长驻进程的墙钟上限：24 小时。
 *
 * **不是"没有上限"**：一条没人管的进程活到机器重启，那是把「杀得掉」换成了一句空话。
 * 也**不是前台那个 120 秒**：前台那个数守的是"别让一条命令挂死这一轮"，而后台这条路
 * 的全部意义就是活过这一轮，把它套上去等于什么都没做。
 */
export const BACKGROUND_TIMEOUT_MS = 24 * 60 * 60_000;

/** 每条进程保留的输出尾巴（字符数）。撞上限丢最旧的。 */
export const DEFAULT_BACKGROUND_OUTPUT_CHARS = 200_000;

export type BackgroundStatus = 'running' | 'exited' | 'killed' | 'failed';

/** 一条长驻进程此刻的样子。**只有身份与状态，没有输出**——输出要 `read` 才走。 */
export interface BackgroundSnapshot {
  readonly id: string;
  /** 模型写的那条命令原文，用来认出这是谁。**不是启动用的 argv。** */
  readonly command: string;
  readonly status: BackgroundStatus;
  /** epoch 毫秒。 */
  readonly startedAt: number;
  readonly exitCode?: number | null | undefined;
  /** 收场原因（被杀 / 起不来 / 到墙钟上限）。**跑着的时候没有这个字段。** */
  readonly reason?: string | undefined;
}

export interface BackgroundReadResult extends BackgroundSnapshot {
  /** 自上次读以来的新增输出。**读完即清空**——第二次读不会重复给同一段。 */
  readonly chunk: string;
  /** 因为撞上缓冲上限被丢掉的字符数（丢的是最旧的）。没丢就是 0。 */
  readonly dropped: number;
}

/** 一次启动。`request` 里那份 argv **必须已经过沙箱包装**（见文件头第 1 条）。 */
export interface BackgroundStartSpec {
  readonly command: string;
  readonly runner: ProcessRunner;
  readonly request: Pick<ProcessRunRequest, 'argv' | 'cwd' | 'env'>;
}

export interface BackgroundProcesses {
  start(spec: BackgroundStartSpec): BackgroundSnapshot;
  /** 读增量与状态。没有这个 id 就是 `undefined`——模型给错 id 要说得出口。 */
  read(id: string): BackgroundReadResult | undefined;
  /** 掐掉。返回它此刻的样子；没有这个 id 就是 `undefined`。 */
  kill(id: string): BackgroundSnapshot | undefined;
  /** 这条会话上的每一条，**含已收场的**：模型要读得到最后那段输出。 */
  list(): readonly BackgroundSnapshot[];
  /** 全部收走（会话归档、宿主收场）。返回**真的收了谁**（已收场的不再报一次）。 */
  killAll(): readonly string[];
}

export interface BackgroundProcessesOptions {
  /** 每条进程保留的输出尾巴，缺省 {@link DEFAULT_BACKGROUND_OUTPUT_CHARS}。 */
  readonly outputLimit?: number | undefined;
  /** 墙钟上限，缺省 {@link BACKGROUND_TIMEOUT_MS}。 */
  readonly timeoutMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

/** 只留尾巴的输出缓冲。**丢最旧的**：服务的最新几行才是被问的那几行。 */
class Tail {
  private buffered = '';

  private droppedChars = 0;

  constructor(private readonly limit: number) {}

  push(text: string): void {
    const merged = this.buffered + text;
    const excess = merged.length - this.limit;
    if (excess <= 0) {
      this.buffered = merged;
      return;
    }
    this.droppedChars += excess;
    this.buffered = merged.slice(excess);
  }

  /** 取走并清空。丢弃计数一并交出并归零——它说的是"这一段里丢了多少"。 */
  drain(): { readonly chunk: string; readonly dropped: number } {
    const taken = { chunk: this.buffered, dropped: this.droppedChars };
    this.buffered = '';
    this.droppedChars = 0;
    return taken;
  }
}

interface Entry {
  readonly id: string;
  readonly command: string;
  readonly startedAt: number;
  readonly controller: AbortController;
  readonly tail: Tail;
  status: BackgroundStatus;
  exitCode?: number | null | undefined;
  reason?: string | undefined;
}

function snapshotOf(entry: Entry): BackgroundSnapshot {
  return {
    id: entry.id,
    command: entry.command,
    status: entry.status,
    startedAt: entry.startedAt,
    ...(entry.exitCode === undefined ? {} : { exitCode: entry.exitCode }),
    ...(entry.reason === undefined ? {} : { reason: entry.reason }),
  };
}

/**
 * 从一次进程结局推出这条长驻进程的终态。
 *
 * **`killed` 与 `failed` 必须分开**（与 `work/job.ts` 的 `statusOf` 同一条理由）：
 * 被叫停不是一次失败，记成失败会让模型以为自己写的命令有问题，转头去改一条本来
 * 没错的命令。
 */
function terminalOf(
  killed: boolean,
  result: ProcessRunResult,
): { status: BackgroundStatus; reason?: string } {
  if (killed) {
    return { status: 'killed', reason: '已被收走' };
  }
  if (result.spawnError !== undefined) {
    return { status: 'failed', reason: `进程没能启动：${result.spawnError}` };
  }
  if (result.timedOut) {
    return { status: 'failed', reason: '后台进程到了墙钟上限，已被收走' };
  }
  return { status: 'exited' };
}

export function createBackgroundProcesses(
  options: BackgroundProcessesOptions = {},
): BackgroundProcesses {
  const entries = new Map<string, Entry>();
  const now = options.now ?? ((): number => Date.now());
  const limit = options.outputLimit ?? DEFAULT_BACKGROUND_OUTPUT_CHARS;
  const timeoutMs = options.timeoutMs ?? BACKGROUND_TIMEOUT_MS;
  let sequence = 0;

  const kill = (id: string): BackgroundSnapshot | undefined => {
    const entry = entries.get(id);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.status === 'running') {
      // 先置终态再中止：结局回调据它把 `killed` 与 `failed` 分开，顺序反了
      // 会撞上"进程已经死了但标志还没置"的窗口（`work/job.ts` 同一条）。
      entry.status = 'killed';
      entry.reason = '已被收走';
      entry.controller.abort();
    }
    return snapshotOf(entry);
  };

  return Object.freeze({
    start(spec: BackgroundStartSpec): BackgroundSnapshot {
      sequence += 1;
      const id = `bg_${String(sequence)}`;
      const entry: Entry = {
        id,
        command: spec.command,
        startedAt: now(),
        controller: new AbortController(),
        tail: new Tail(limit),
        status: 'running',
      };
      entries.set(id, entry);

      // **不 await**：起一条长驻进程这件事本身要立刻返回，否则"后台"二字不成立。
      void spec.runner
        .run({
          ...spec.request,
          timeoutMs,
          signal: entry.controller.signal,
          // 端口只做增量交付：累积与按上限收走都归本模块（见 `ProcessRunRequest.streamOnly`）。
          streamOnly: true,
          detached: true,
          onOutput: (chunk) => {
            entry.tail.push(chunk);
          },
        })
        .then((result) => {
          const settled = terminalOf(entry.status === 'killed', result);
          entry.status = settled.status;
          entry.exitCode = result.exitCode;
          entry.reason = settled.reason;
        })
        .catch((error: unknown) => {
          // 端口本身炸了（不是命令失败）。**仍然要落终态**：不落的话这条永远
          // 写着"跑着"，而进程早就没了——那正是数不清的僵尸的来路。
          entry.status = 'failed';
          entry.reason = `运行器异常：${error instanceof Error ? error.message : String(error)}`;
        });

      return snapshotOf(entry);
    },

    read(id: string): BackgroundReadResult | undefined {
      const entry = entries.get(id);
      if (entry === undefined) {
        return undefined;
      }
      return { ...snapshotOf(entry), ...entry.tail.drain() };
    },

    kill,

    list(): readonly BackgroundSnapshot[] {
      return [...entries.values()].map(snapshotOf);
    },

    killAll(): readonly string[] {
      const alive = [...entries.values()]
        .filter((entry) => entry.status === 'running')
        .map((entry) => entry.id);
      for (const id of alive) {
        kill(id);
      }
      return alive;
    },
  });
}
