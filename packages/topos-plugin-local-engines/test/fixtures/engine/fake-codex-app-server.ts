/**
 * **线协议层的假 Codex app-server（stdio JSON-RPC）。**
 *
 * 两种用法：
 *
 *  - {@link fakeAppServer}：按方法应答的脚本化进程。`initialize`、`thread/start`、`thread/resume`、
 *    `thread/unsubscribe`、`turn/start`、`turn/interrupt`、`model/list` 各给最小成功应答，形状取自
 *    `research/codex-schema/v2/*Response.json`；轮次可自动完成，也可按住由用例逐条推送（交错、迟到、
 *    退出）。每个进程记下收到的请求与对服务端请求的答复，作为副作用计数的依据。
 *  - {@link replayAppServer}：按脱敏录制回放（`recording.ts` 还原），见该函数说明。
 *
 * 不含任何原始 CLI 输出。
 */
import type { DuplexProcess, ProcessExit, ProcessLaunch, ProcessSupervisor } from '@/ports.js';

import type { RecordedLine } from '@test/fixtures/engine/recording.js';

export interface ClientMessage {
  readonly id?: string | number;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: unknown;
  readonly error?: unknown;
}

export interface FakeCodexProcess {
  readonly index: number;
  readonly launch: ProcessLaunch;
  /** 客户端发来的请求与通知（带 `method`），按到达顺序。 */
  readonly requests: ClientMessage[];
  /** 客户端对服务端请求的答复（不带 `method`）。 */
  readonly replies: ClientMessage[];
  /** 本进程开出的轮次（脚本化服务器才有）。 */
  readonly turns: { readonly threadId: string; readonly turnId: string }[];
  readonly exited: boolean;
  readonly stops: number;
  notify(method: string, params: Record<string, unknown>): void;
  /** 服务端向客户端发一条请求（例如审批）。 */
  request(id: string | number, method: string, params: Record<string, unknown>): void;
  /** 推一行原样文本（用来制造解析失败）。 */
  raw(text: string): void;
  /** 进程意外退出（EOF）。 */
  exit(code?: number): void;
  /** 按住的轮次：发完成通知（可带一条正文）。 */
  complete(threadId: string, turnId: string, status?: string, text?: string): void;
}

export interface FakeAppServerScript {
  /** 为真时 `turn/start` 只应答不完成，由用例 `complete`。 */
  readonly hold?: boolean;
  /** `turn/interrupt` 应答后是否立即推 `interrupted` 完成；缺省是。 */
  readonly interruptCompletes?: boolean;
  /** 不应答这些方法（制造超时）。 */
  readonly silent?: readonly string[];
  /** `thread/resume` 失败（原生会话无法续接）。 */
  readonly resumeFails?: boolean;
  /** 设了就让每次启动都以它失败（模拟平台拒绝）。 */
  readonly launchError?: unknown;
  /** 每条请求先交给它；返回真即已自行处理。 */
  onRequest?(process: FakeCodexProcess, message: ClientMessage): boolean;
}

export interface FakeAppServer extends ProcessSupervisor {
  readonly processes: FakeCodexProcess[];
  /** 所有进程收到的某方法请求。 */
  requestsOf(method: string): ClientMessage[];
}

interface Internal extends FakeCodexProcess {
  exited: boolean;
  stops: number;
}

function line(launch: ProcessLaunch, value: unknown): void {
  launch.stdout(new TextEncoder().encode(`${JSON.stringify(value)}\n`));
}

function textOf(params: Record<string, unknown> | undefined): string {
  const input = Array.isArray(params?.input) ? (params.input as Record<string, unknown>[]) : [];
  return input.map((item) => String(item.text ?? '')).join('');
}

/** 一个可写可停的进程壳：写入逐行交给 `receive`，退出只结算一次。 */
function processShell(
  launch: ProcessLaunch,
  index: number,
  receive: (process: Internal, message: ClientMessage) => void,
  replied?: (process: Internal) => void,
): { process: Internal; handle: DuplexProcess } {
  let resolve!: (exit: ProcessExit) => void;
  const exited = new Promise<ProcessExit>((done) => {
    resolve = done;
  });
  let buffer = '';
  const process: Internal = {
    index,
    launch,
    requests: [],
    replies: [],
    turns: [],
    exited: false,
    stops: 0,
    notify: (method, params) => !process.exited && line(launch, { method, params }),
    request: (id, method, params) => !process.exited && line(launch, { id, method, params }),
    raw: (text) => launch.stdout(new TextEncoder().encode(`${text}\n`)),
    exit(code = 0) {
      if (!process.exited) {
        process.exited = true;
        resolve({ code });
      }
    },
    complete(threadId, turnId, status = 'completed', text) {
      if (text !== undefined) {
        const itemId = `item-${turnId}`;
        process.notify('item/agentMessage/delta', { threadId, turnId, itemId, delta: text });
      }
      process.notify('turn/completed', { threadId, turn: { id: turnId, status, error: null } });
    },
  };
  const handle: DuplexProcess = {
    exited,
    async write(data) {
      if (process.exited) {
        throw new Error('进程已退出');
      }
      buffer += data;
      let end = buffer.indexOf('\n');
      while (end >= 0) {
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        const message = JSON.parse(text) as ClientMessage;
        (message.method === undefined ? process.replies : process.requests).push(message);
        if (message.method !== undefined) {
          receive(process, message);
        } else {
          replied?.(process);
        }
        end = buffer.indexOf('\n');
      }
    },
    end() {},
    async stop() {
      process.stops += 1;
      process.exit(0);
    },
  };
  return { process, handle };
}

/** 脚本化假 app-server：每次 `launch` 一个独立进程，标识在本服务器内全局递增。 */
export function fakeAppServer(script: FakeAppServerScript = {}): FakeAppServer {
  let counter = 0;
  const processes: Internal[] = [];
  const answer = (process: Internal, message: ClientMessage): void => {
    if (script.onRequest?.(process, message) === true || message.id === undefined) {
      return;
    }
    const method = message.method ?? '';
    if (script.silent?.includes(method)) {
      return;
    }
    const reply = (result: unknown) => line(process.launch, { id: message.id, result });
    const params = message.params ?? {};
    if (method === 'initialize') {
      reply({ userAgent: 'fake', platformFamily: 'unix', platformOs: 'macos' });
    } else if (method === 'thread/start') {
      reply({ thread: { id: `thread-${++counter}` }, model: 'gpt-fake' });
    } else if (method === 'thread/resume') {
      if (script.resumeFails) {
        line(process.launch, { id: message.id, error: { code: -32600, message: 'no rollout' } });
      } else {
        reply({ thread: { id: params.threadId }, model: 'gpt-fake' });
      }
    } else if (method === 'thread/unsubscribe') {
      reply({ status: 'unsubscribed' });
    } else if (method === 'turn/start') {
      const turnId = `turn-${++counter}`;
      reply({ turn: { id: turnId, status: 'inProgress', items: [], error: null } });
      const threadId = String(params.threadId);
      process.turns.push({ threadId, turnId });
      process.notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress' } });
      if (!script.hold) {
        process.complete(threadId, turnId, 'completed', `reply:${textOf(params)}`);
      }
    } else if (method === 'turn/interrupt') {
      reply({});
      if (script.interruptCompletes !== false) {
        process.complete(String(params.threadId), String(params.turnId), 'interrupted');
      }
    } else if (method === 'model/list') {
      reply({
        data: [
          {
            id: 'gpt-a',
            model: 'gpt-a',
            displayName: 'GPT A',
            hidden: false,
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [{ reasoningEffort: 'high' }],
            inputModalities: ['text'],
          },
        ],
        nextCursor: null,
      });
    } else {
      line(process.launch, { id: message.id, error: { code: -32601, message: 'unknown' } });
    }
  };
  return {
    processes,
    requestsOf: (method) =>
      processes.flatMap((process) => process.requests.filter((one) => one.method === method)),
    async launch(launch) {
      if (script.launchError !== undefined) {
        throw script.launchError;
      }
      const { process, handle } = processShell(launch, processes.length, answer);
      processes.push(process);
      return handle;
    },
    async dispose() {},
  };
}

export { textOf as turnInputText };

/**
 * **按录制回放的假 app-server。** 录制按 `spawn` 事件切成进程段；每段内逐行推进：
 *
 *  - `receive` 且带 `id` 不带 `method`（应答）：要等客户端发出与录制里**同方法**（带 `threadId` 的还要
 *    同 thread）且尚未配对的最早一条请求，再把录制的应答换成客户端的 `id` 交回；没等到就停在这一行。
 *  - 其余 `receive`（通知、服务端请求）：直接推送。
 *  - `process-exit`：进程退出（EOF）。**最后一段末尾的那次退出不回放**：那是探针收场时自己关掉的
 *    （录制在它之前已记下 `multi-observed` / `filesystem-result`），不是程序的行为。
 *
 * 只推进被客户端请求「解锁」的部分，所以客户端的请求顺序可以与录制不同，只要同方法的先后一致。
 */
export function replayAppServer(lines: readonly RecordedLine[]): FakeAppServer {
  const segments: RecordedLine[][] = [];
  for (const row of lines) {
    if (row.event === 'spawn') {
      segments.push([]);
    } else if (segments.length > 0) {
      segments.at(-1)!.push(row);
    }
  }
  const last = segments.at(-1);
  const tail = last?.map((row) => row.event).lastIndexOf('process-exit') ?? -1;
  if (last !== undefined && tail >= 0) {
    last.splice(tail, 1);
  }
  const processes: Internal[] = [];
  return {
    processes,
    requestsOf: (method) =>
      processes.flatMap((process) => process.requests.filter((one) => one.method === method)),
    async launch(launch) {
      const segment = segments[processes.length];
      if (segment === undefined) {
        throw new Error('录制里没有更多进程');
      }
      const cursor = { at: 0 };
      /** 已为哪一行服务端请求让过一个 tick。 */
      let paced = -1;
      /** 录制请求 id → 客户端请求 id。 */
      const matched = new Map<unknown, string | number>();
      const advance = (process: Internal): void => {
        while (cursor.at < segment.length && !process.exited) {
          const row = segment[cursor.at]!;
          const data = row.data as ClientMessage;
          if (row.event === 'process-exit') {
            cursor.at += 1;
            process.exit(0);
            return;
          }
          if (row.event === 'send' && data.method === undefined && data.id !== undefined) {
            // 录制里客户端对服务端请求的答复：等客户端也答了同一个 id 才往下推（服务端请求的 id 原样转发）。
            if (!process.replies.some((reply) => reply.id === data.id)) {
              return;
            }
            cursor.at += 1;
            continue;
          }
          if (row.event !== 'receive') {
            cursor.at += 1;
            continue;
          }
          if (data.id !== undefined && typeof data.method !== 'string') {
            const client = matched.get(data.id);
            if (client === undefined) {
              return;
            }
            cursor.at += 1;
            line(launch, { ...data, id: client });
            continue;
          }
          if (data.id !== undefined && typeof data.method === 'string' && paced !== cursor.at) {
            // 服务端请求：真实录制里它与前一条应答隔着数秒，先让客户端处理完已到的应答（一个事件循环
            // tick，刻意制造交错，不是等待断言），再推送。
            paced = cursor.at;
            setTimeout(() => advance(process), 0);
            return;
          }
          cursor.at += 1;
          line(launch, data);
        }
      };
      const sends = segment.filter((row) => row.event === 'send');
      const match = (self: Internal, message: ClientMessage): void => {
        if (message.id === undefined || message.method === undefined) {
          return;
        }
        const thread = message.params?.threadId;
        const recorded = sends.find((row) => {
          const data = row.data as ClientMessage;
          return (
            data.method === message.method &&
            !matched.has(data.id) &&
            (typeof thread !== 'string' || data.params?.threadId === thread)
          );
        });
        if (recorded !== undefined) {
          matched.set((recorded.data as ClientMessage).id, message.id);
        }
        queueMicrotask(() => advance(self));
      };
      const { process, handle } = processShell(launch, processes.length, match, (self) =>
        queueMicrotask(() => advance(self)),
      );
      processes.push(process);
      queueMicrotask(() => advance(process));
      return handle;
    },
    async dispose() {},
  };
}
