/**
 * stdio 行式 JSON 传输（design D1，tasks 2.4）。
 *
 * `--transport stdio` 存在的理由，是让**真正的跨进程路径**被日常跑到，
 * 而不是等到接插件宿主那天才第一次发现帧里塞了个过不去的东西。
 * 它与同进程传输共用 `codec-pipe.ts`，因此两边的帧结构一致不是靠约定，
 * 而是靠**同一段代码**。
 *
 * 一条不可退让的口径：**标准输出是帧的专用通道**。
 * 运行时侧任何日志、警告、进度都必须走标准错误——往标准输出写一行人类可读的话，
 * 就是往帧流里插一行解不开的东西。这条在两侧都写死：服务端只有 `write(line)`
 * 能碰 stdout，客户端把子进程的 stderr 原样转出去而不参与分帧。
 */
import { spawn } from 'node:child_process';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

import { createClientTransport, createServerTransport } from './codec-pipe.js';
import { createEmitter, createLatch } from './emitter.js';
import { createLineSplitter } from './line-stream.js';
import type {
  ClientTransport,
  ServerTransport,
  WireCloseReason,
  WireLine,
  WirePort,
} from './types.js';

/** 注入点：测试里换成假的 spawn，就不必真起进程也能覆盖错误分支。 */
export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

interface StreamPortInput {
  readonly input: Readable;
  readonly output: Writable;
  readonly maxLineBytes?: number | undefined;
  readonly onOverflow?: ((droppedBytes: number) => void) | undefined;
  /** 本端主动关闭时做的收尾（结束管道、杀子进程）。 */
  readonly onLocalClose?: (() => Promise<void> | void) | undefined;
}

/**
 * 把一对可读/可写流接成 `WirePort`。
 *
 * 写入用 `\n` 结尾，且**不做背压等待**：帧是小消息，逐帧 await drain 会把
 * 事件循环切得粉碎；管道满时 Node 自己会缓冲。真正的风险不是背压，
 * 而是**忘了处理 EPIPE**——对端先退出时写入会抛，那不是本端的错误。
 */
function createStreamPort(input: StreamPortInput): WirePort {
  const lines = createEmitter<WireLine>();
  const closing = createLatch<WireCloseReason>();
  const splitter = createLineSplitter({
    ...(input.maxLineBytes === undefined ? {} : { maxLineBytes: input.maxLineBytes }),
    ...(input.onOverflow === undefined ? {} : { onOverflow: input.onOverflow }),
  });

  input.input.setEncoding('utf8');
  input.input.on('data', (chunk: string) => {
    for (const line of splitter.push(chunk)) {
      lines.emit(line);
    }
  });
  input.input.on('end', () => {
    for (const line of splitter.flush()) {
      lines.emit(line);
    }
    closing.settle({ origin: 'remote', detail: '对端关闭了标准输出' });
  });
  input.input.on('error', (error: Error) => {
    closing.settle({ origin: 'error', detail: error.message });
  });
  // EPIPE 不是本端的错，但也不能让它变成 unhandled error 把进程带走。
  input.output.on('error', (error: Error) => {
    closing.settle({ origin: 'error', detail: error.message });
  });

  return {
    write(line: WireLine): void {
      if (closing.settled) {
        return;
      }
      input.output.write(`${line}\n`);
    },
    onLine: (listener) => lines.add(listener),
    onClose: (listener) => closing.add(listener),
    async close(): Promise<void> {
      closing.settle({ origin: 'local' });
      await input.onLocalClose?.();
    },
  };
}

export interface StdioServerOptions {
  /** 缺省是本进程的标准输入输出——子进程模式下就该是它。 */
  readonly input?: Readable;
  readonly output?: Writable;
  readonly maxLineBytes?: number;
}

/**
 * 运行时侧（被 spawn 的那个进程）：从标准输入读客户端帧，往标准输出写服务端帧。
 */
export function createStdioServerTransport(options: StdioServerOptions = {}): ServerTransport {
  const port = createStreamPort({
    input: options.input ?? process.stdin,
    output: options.output ?? process.stdout,
    maxLineBytes: options.maxLineBytes,
  });
  return createServerTransport(port);
}

export interface StdioClientOptions {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly maxLineBytes?: number;
  /** 子进程的标准错误。**不参与分帧**，原样转给调用方。 */
  readonly onStderr?: (chunk: string) => void;
  readonly spawn?: SpawnFn;
}

export interface StdioClientTransport extends ClientTransport {
  readonly pid: number | undefined;
  /** 子进程的退出码。`null` 表示被信号杀死。 */
  readonly exited: Promise<number | null>;
}

/** 客户端侧（命令行）：spawn 出运行时进程，双向说同一套帧。 */
export function createStdioClientTransport(options: StdioClientOptions): StdioClientTransport {
  const spawnFn = options.spawn ?? spawn;
  const child = spawnFn(options.command, options.args ?? [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    /*
     * 运行时进程是 node.exe——一个 **console 子系统**程序。父进程手里没有控制台时
     * （被 GUI 壳起的那种），系统会替它**新建一个带窗口的控制台**：用户每起一次运行时
     * 就多一个黑框。三条 stdio 全是管道，这个标志因此确实生效（libuv 只在**没有任何一路
     * 走继承**时才发 `CREATE_NO_WINDOW`）。
     */
    windowsHide: true,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: options.env }),
  });

  const exitLatch = createLatch<number | null>();
  child.on('exit', (code) => {
    exitLatch.settle(code);
  });

  if (options.onStderr !== undefined && child.stderr !== null) {
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', options.onStderr);
  }

  const port = createStreamPort({
    input: child.stdout as Readable,
    output: child.stdin as Writable,
    maxLineBytes: options.maxLineBytes,
    onLocalClose: () => {
      child.stdin?.end();
      // 关闭 = 请对端收摊。给不给宽限期是命令层的事（中止帧先行、再等退出），
      // 传输层只负责把管道合上；强杀留给调用方，免得把一次正常收尾变成 SIGTERM。
    },
  });

  const transport = createClientTransport(port);
  return Object.assign(transport, {
    get pid(): number | undefined {
      return child.pid;
    },
    exited: new Promise<number | null>((resolve) => {
      exitLatch.add(resolve);
    }),
  });
}
