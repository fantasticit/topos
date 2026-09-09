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
 * 长驻进程要的两件事由 `ProcessRunRequest` 上两个**可选**字段开：`streamOnly`
 * （只走增量交付、不累积、不按上限收走）与 `detached`（独立进程组，收走时连同整组）。
 * 不给即行为一字不变——既有调用方一处都不用改，理由与 `signal` 当初一字不差。
 *
 * **`detached` 在 Windows 上被无条件降级**（见 `detachedFor`）：它在那个平台上换不来
 * 进程组，却会把整棵进程树的控制台抽掉，于是孙进程各自弹一个黑框。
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
    /** 只走增量交付：不累积全文，也不报告溢出（于是调用方不会去收进程）。 */
    private readonly streamOnly = false,
  ) {}

  push(chunk: Buffer): boolean {
    if (this.streamOnly) {
      this.deliver(chunk);
      return false;
    }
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

/**
 * 这一次到底要不要独立进程组。**Windows 上一律不要**，哪怕调用方要了。
 *
 * ## 一、在这个平台上它什么都换不来
 *
 * libuv 把 `UV_PROCESS_DETACHED` 翻成 `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`
 * （`src/win/process.c`）。后者确实建了个进程组，但它只服务于
 * `GenerateConsoleCtrlEvent`（Ctrl+C / Ctrl+Break），而 Node 没有那个 API——
 * 下面 `killAll` 里 `process.kill(-pid)` 那条快路在 Windows 上**永远走进 catch**，
 * 收走仍只到直接子进程。
 *
 * ## 二、它把整棵树的控制台抽掉了，代价由孙进程付
 *
 * `DETACHED_PROCESS` 的语义就是「一个控制台都不给」，而 Win32 文档对
 * `CREATE_NO_WINDOW` 的规定是：**与 `CREATE_NEW_CONSOLE` 或 `DETACHED_PROCESS`
 * 同用时忽略本标志**。也就是说这条路上 `windowsHide: true` 是**空转的**。
 *
 * 直接子进程自己确实不弹窗（它压根没有控制台），出事的是它再起的那一层。Windows 上
 * 模型的每一条命令都是 `[node.exe, runner.js, …, --, powershell.exe, …]` 这个形状：
 * PowerShell 是**孙**进程，由受限令牌启动器经 `CreateProcessAsUserW` 起，而那一层
 * **刻意不带** `CREATE_NO_WINDOW`（带了子进程会在 DLL 初始化就死，见
 * `exec/backends/windows-acl.ts` 文件头）。父进程没有控制台、子进程又是 console
 * 子系统程序、还没带任何控制台标志——系统于是**新建一个带窗口的控制台**给它。
 *
 * 于是用户看到的正是那两种形态：命令自己跑完就退的，窗口**闪一下**；被收走的那些，
 * 窗口**留在那儿不关**——握着它的是孙进程，而这一次收走够不着孙进程。
 *
 * ## 三、不给 `detached` 时这一切都不发生
 *
 * `windowsHide: true` 这时真的生效，子进程拿到的是一个**无窗口的控制台**
 * （不是没有控制台），孙进程原样继承它。整棵树因此一个窗口都不弹，且这条继承链
 * 是孙进程唯一的指望——它自己那一层我们改不了。
 *
 * Unix 侧一字不变：那里 `detached` 是真的进程组，也是 `killAll` 能连孙进程一起收走
 * 的全部依据。
 */
export function detachedFor(platform: string, requested: boolean | undefined): boolean {
  return requested === true && platform !== 'win32';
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
        const streamOnly = request.streamOnly === true;
        // 两路各一个解码器：交错的两路共用一个，会把彼此的半个字符拼在一起。
        const out = new Sink(limit, request.onOutput, streamOnly);
        const err = new Sink(limit, request.onOutput, streamOnly);
        const detached = detachedFor(process.platform, request.detached);
        const child = spawn(command, args, {
          cwd: request.cwd,
          env: { ...request.env },
          /*
           * 这条端口没有 stdin 字段，因此 fd 0 从起跑起就是 EOF。保留默认的 pipe
           * 却不写也不关，会让 Claude Code 一类命令先等三秒再报警，甚至让只等输入的
           * 程序一直挂到超时；那不是调用方的输入慢，而是端口虚构了一条输入通道。
           */
          stdio: ['ignore', 'pipe', 'pipe'],
          // Windows 上这一条是**整棵进程树**的窗口开关：子进程拿到一个无窗口的控制台，
          // 它再起的孙进程原样继承。抽掉这个控制台的只有 `detached`，见 `detachedFor`。
          windowsHide: true,
          detached,
        });

        /**
         * 收走这条命令。
         *
         * **独立进程组时杀的是整组**（`kill(-pid)`）：`pnpm dev` 起的是
         * `pnpm` → `node`，只杀那层壳的结果是端口仍被占着，而账上写着"已经杀掉了"。
         * 组已经没了（进程刚退完）时退回单杀——退回去只是回到旧行为，不该让一次收尾
         * 抛出去。**Windows 上根本不会走到这条快路**：那里 `detached` 已经在
         * `detachedFor` 被降级掉了，而它本来也换不来一个杀得动的进程组。
         */
        const killAll = (): void => {
          /*
           * 前台命令不建独立进程组；它的孙进程可能继续握着从父进程继承的管道。
           * 直接子进程已经被杀时，若本端仍等那些管道自然关闭，`close` 会一直拖到孙进程
           * 自己退出。终止路径不再接收后续输出，因此主动关闭本端管道，让结果按直接
           * 子进程的真实结局及时结算。
           */
          const closePipes = (): void => {
            child.stdout?.destroy();
            child.stderr?.destroy();
          };
          const pid = child.pid;
          if (detached && pid !== undefined) {
            try {
              process.kill(-pid, 'SIGKILL');
              closePipes();
              return;
            } catch {
              /* 组没了或平台不支持：退回单杀。 */
            }
          }
          child.kill('SIGKILL');
          closePipes();
        };

        let timedOut = false;
        let settled = false;
        const timer = setTimeout(() => {
          timedOut = true;
          killAll();
        }, request.timeoutMs);

        // 中止：与超时用同一把 SIGKILL，但**不置 `timedOut`**——"跑太久"与"有人叫停"
        // 是两回事，混成一个标志会让模型把一次用户取消读成"我的命令太慢了"。
        // 已经中止的信号也要处理：`abort` 早于 spawn 时不会再有事件，只能立刻收。
        const abort = (): void => {
          killAll();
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
            killAll();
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
