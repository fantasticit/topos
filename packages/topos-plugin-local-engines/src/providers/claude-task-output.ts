/**
 * **Claude Code 前台命令的实时输出：轮询 SDK 未声明的任务输出读取方法。**
 *
 * 用户裁决（`specs/engine/boundary.md` 补充裁决）：采用 Query 实例上类型未声明的
 * `getTaskOutput(taskId)`（已装 `sdk.mjs` 里即 `get_task_output` 控制请求；应答
 * `{ output, total_bytes, truncated }`，`output` 只是最后 8 KiB，见 `sdk.d.ts` 的
 * `SDKControlGetTaskOutputResponse`）；不可用时自动降级为「执行中、结束后显示完整输出」，
 * **降级不加任何说明文字**。
 *
 * - 触发：`system/task_started` 带 `tool_use_id`、`is_backgrounded === false`，且对得上本轮一个已开始的
 *   命令类工具调用（`research/verification.md` V06 第二批：前台 Bash 也登记为 `local_bash` 任务）。
 * - 节奏：每 {@link TASK_OUTPUT_POLL_MS} 一次（探针实测值），同一任务最多一个在途请求；该任务的
 *   `task_notification`、对应工具结果、回合结束或中断即停。
 * - 增量：`total_bytes` 没长就没有新内容；否则用上一次快照的末尾作锚点在新快照里对位，只送锚点之后的
 *   一截（`completionRest`），对不上（两次之间超出 8 KiB）就把新尾部整段补上，不插任何标记。
 *   stdout 与 stderr 已被程序合并，按纯文本追加。
 * - 降级：实例上没有该方法、调用报错或应答形状不认识，本会话从此不再轮询（{@link TaskOutputChannel}）。
 */
import { claudeKind } from './engine-events.js';
import { completionRest } from './output-stream.js';
import { record } from './shared.js';

/** 两次读取的间隔；内部节流，不是产品承诺。 */
export const TASK_OUTPUT_POLL_MS = 250;

/** 本会话的读取通道是否仍可用；一次失败即整会话降级，跨轮次保留。 */
export interface TaskOutputChannel {
  available: boolean;
}

export interface TaskOutputTimers {
  setTimeout(run: () => void, delay: number): unknown;
  clearTimeout(handle: unknown): void;
}

const systemTimers: TaskOutputTimers = {
  setTimeout: (run, delay) => setTimeout(run, delay),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

interface Poll {
  readonly taskId: string;
  readonly callId: string;
  /** 上一次读到的尾部快照，下一次对位用。 */
  shown: string;
  total: number;
  timer: unknown;
  done: boolean;
}

type ReadOutput = (taskId: string) => Promise<unknown>;

export class ClaudeTaskOutput {
  private readonly commands = new Set<string>();
  private readonly polls = new Map<string, Poll>();
  private readonly timers: TaskOutputTimers;
  private readonly interval: number;
  private stopped = false;

  public constructor(
    private readonly options: {
      /** SDK 的 Query 实例；方法在类型之外，按运行时探测。 */
      readonly source: object;
      readonly channel: TaskOutputChannel;
      readonly emit: (callId: string, text: string) => void;
      readonly timers?: TaskOutputTimers;
      readonly intervalMs?: number;
    },
  ) {
    this.timers = options.timers ?? systemTimers;
    this.interval = options.intervalMs ?? TASK_OUTPUT_POLL_MS;
  }

  /** 每一条 SDK 消息都过一遍：登记命令调用、开始与结束轮询。 */
  public observe(value: Record<string, unknown>): void {
    if (value.type === 'assistant') {
      this.remember(record(value.message).content);
    } else if (value.type === 'system' && value.subtype === 'task_started') {
      this.start(value);
    } else if (value.type === 'system' && value.subtype === 'task_notification') {
      this.finish((poll) => poll.taskId === value.task_id);
    } else if (value.type === 'user') {
      const content = record(value.message).content;
      const ended = new Set(
        (Array.isArray(content) ? content : [])
          .map(record)
          .filter((block) => block.type === 'tool_result')
          .map((block) => block.tool_use_id),
      );
      this.finish((poll) => ended.has(poll.callId));
    }
  }

  /** 回合结束或中断：停掉本轮全部轮询，迟到的应答一律丢弃。 */
  public stop(): void {
    this.stopped = true;
    this.finish(() => true);
  }

  private remember(content: unknown): void {
    for (const block of (Array.isArray(content) ? content : []).map(record)) {
      if (block.type === 'tool_use' && typeof block.id === 'string') {
        if (claudeKind(String(block.name)) === 'exec') {
          this.commands.add(block.id);
        }
      }
    }
  }

  private start(value: Record<string, unknown>): void {
    const { tool_use_id: callId, task_id: taskId } = value;
    if (
      this.stopped ||
      !this.options.channel.available ||
      typeof callId !== 'string' ||
      typeof taskId !== 'string' ||
      value.is_backgrounded !== false ||
      !this.commands.has(callId) ||
      this.polls.has(taskId)
    ) {
      return;
    }
    const read = this.reader();
    if (read === undefined) {
      this.degrade();
      return;
    }
    const poll: Poll = { taskId, callId, shown: '', total: 0, timer: undefined, done: false };
    this.polls.set(taskId, poll);
    this.schedule(poll, read);
  }

  private reader(): ReadOutput | undefined {
    const source = this.options.source as { getTaskOutput?: unknown };
    const method = source.getTaskOutput;
    return typeof method === 'function'
      ? (taskId) => (method as (id: string) => Promise<unknown>).call(source, taskId)
      : undefined;
  }

  private schedule(poll: Poll, read: ReadOutput): void {
    poll.timer = this.timers.setTimeout(() => {
      poll.timer = undefined;
      void this.tick(poll, read);
    }, this.interval);
  }

  private async tick(poll: Poll, read: ReadOutput): Promise<void> {
    if (poll.done) {
      return;
    }
    let response: Record<string, unknown>;
    try {
      response = record(await read(poll.taskId));
    } catch {
      this.degrade();
      return;
    }
    if (poll.done) {
      return;
    }
    if (typeof response.output !== 'string' || typeof response.total_bytes !== 'number') {
      this.degrade();
      return;
    }
    if (response.total_bytes > poll.total) {
      const rest = completionRest(poll.shown, response.output);
      poll.shown = response.output;
      poll.total = response.total_bytes;
      if (rest !== '') {
        this.options.emit(poll.callId, rest);
      }
    }
    this.schedule(poll, read);
  }

  private degrade(): void {
    this.options.channel.available = false;
    this.finish(() => true);
  }

  private finish(match: (poll: Poll) => boolean): void {
    for (const poll of [...this.polls.values()].filter(match)) {
      poll.done = true;
      if (poll.timer !== undefined) {
        this.timers.clearTimeout(poll.timer);
        poll.timer = undefined;
      }
      this.polls.delete(poll.taskId);
    }
  }
}
