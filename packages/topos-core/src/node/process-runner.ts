/**
 * `ProcessRunner` 的 Node 实现：真起一个子进程。
 *
 * 与本层其余适配器同规矩——只做最薄的转接，不含任何判定。「这次算不算沙箱故障」
 * 全在 `src/exec/classify.ts`，「退出码 1 算不算失败」全在 `src/tools/search.ts`；
 * 这里只如实回报**发生了什么**。
 *
 * 三件必须做对的事：
 *
 *  1. **环境变量表原样下发，不与 `process.env` 合并。** 合并等于把宿主的一切
 *     （含凭证）默认交给受限进程，而这条泄漏路径不会有任何测试变红。
 *  2. **超时要真的把进程收走。** 只报「超时了」却留着进程，等于把一个卡死的命令
 *     留在机器上，下一条命令还得和它抢资源。
 *  3. **输出有字节上限。** 没有它，一条 `yes` 就能在超时到来之前吃光内存。
 *     撞上限时**只保留前缀**并杀掉进程，且如实置 `outputTruncated`——
 *     悄悄丢掉后半截而不说，比丢掉本身更糟。
 *
 * 已知局限：`kill` 只作用于直接子进程。shell 派生出的孙进程若脱离了进程组，
 * 可能存活下来。要根治得用独立进程组（`detached` + `kill(-pid)`），
 * 那会连带影响信号转发与 Windows 语义，属于独立的一项。
 */
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

import type { ProcessRunRequest, ProcessRunResult, ProcessRunner } from '../tools/ports.js';

const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/** 单路输出的收集器：按剩余额度截断，超出即报告，绝不悄悄丢。 */
class Sink {
  private readonly chunks: Buffer[] = [];

  /**
   * 增量交付专用的解码器。
   *
   * **不能对每个分片各自 `toString('utf8')`**：一个多字节字符会被读成两个分片，
   * 分开解就是两个替换字符，而它恰好是中文输出的常态。`StringDecoder` 把半个字符
   * 留到下一次——这是"边跑边交付"与"结束后一次性解码"唯一的差别所在。
   */
  private readonly decoder = new StringDecoder('utf8');

  private bytes = 0;

  overflowed = false;

  constructor(
    private readonly limit: number,
    private readonly onText?: ((text: string) => void) | undefined,
  ) {}

  push(chunk: Buffer): boolean {
    const room = this.limit - this.bytes;
    if (room <= 0) {
      this.overflowed = true;
      return true;
    }
    const kept = chunk.length <= room ? chunk : chunk.subarray(0, room);
    this.chunks.push(kept);
    this.bytes += kept.length;
    this.overflowed = this.overflowed || kept.length < chunk.length;
    this.deliver(kept);
    return this.overflowed;
  }

  private deliver(kept: Buffer): void {
    if (this.onText === undefined) {
      return;
    }
    const text = this.decoder.write(kept);
    if (text !== '') {
      this.onText(text);
    }
  }

  text(): string {
    return Buffer.concat(this.chunks).toString('utf8');
  }
}

export function createNodeProcessRunner(): ProcessRunner {
  return Object.freeze({
    run(request: ProcessRunRequest): Promise<ProcessRunResult> {
      const [command, ...args] = request.argv;
      if (command === undefined || command === '') {
        return Promise.reject(
          new Error('argv 至少要有一个非空的程序名；本端口收的是确切的 argv，不是 shell 字符串。'),
        );
      }
      return new Promise<ProcessRunResult>((resolve) => {
        const limit = request.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
        // 两路各一个解码器：交错的两路共用一个，会把彼此的半个字符拼在一起。
        const out = new Sink(limit, request.onOutput);
        const err = new Sink(limit, request.onOutput);
        const child = spawn(command, args, {
          cwd: request.cwd,
          env: { ...request.env },
          windowsHide: true,
        });

        let timedOut = false;
        let settled = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, request.timeoutMs);

        // 中止：与超时用同一把 SIGKILL，但**不置 `timedOut`**——"跑太久"与"有人叫停"
        // 是两回事，混成一个标志会让模型把一次用户取消读成"我的命令太慢了"。
        // 已经中止的信号也要处理：`abort` 早于 spawn 时不会再有事件，只能立刻收。
        const abort = (): void => {
          child.kill('SIGKILL');
        };
        if (request.signal !== undefined) {
          if (request.signal.aborted) {
            abort();
          } else {
            request.signal.addEventListener('abort', abort, { once: true });
          }
        }

        const finish = (extra: Partial<ProcessRunResult>): void => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          request.signal?.removeEventListener('abort', abort);
          resolve({
            exitCode: null,
            outputTruncated: out.overflowed || err.overflowed,
            stderr: err.text(),
            stdout: out.text(),
            timedOut,
            ...extra,
          });
        };

        const collect = (sink: Sink) => (chunk: Buffer) => {
          if (sink.push(chunk)) {
            child.kill('SIGKILL');
          }
        };
        child.stdout?.on('data', collect(out));
        child.stderr?.on('data', collect(err));

        // spawn 失败（程序不存在、cwd 不存在）走 error 而不是 close：
        // 伪造一个退出码会让「没起来」与「起来了但失败了」再也分不开。
        child.on('error', (error: Error) => {
          finish({ spawnError: error.message });
        });
        child.on('close', (code: number | null, signal: string | null) => {
          finish({ exitCode: code, signal });
        });
      });
    },
  });
}
