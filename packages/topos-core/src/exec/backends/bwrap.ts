/**
 * Linux 后端之一：bubblewrap（`bwrap`）。
 *
 * 手段是**挂载命名空间**：先把整个根**只读**绑定进沙箱，再按策略把需要可写的根
 * 读写绑定回来。写限制因此由内核在 VFS 层强制，且随进程树继承——子进程、
 * 孙进程一视同仁，不存在「只管第一层」的窟窿。
 *
 * ## 三处刻意的「不做」
 *
 * 1. **没有 `--unshare-net`**。网络管控不在 `SandboxMode` 的词汇表内（design D2），
 *    它是独立接缝。在这里顺手关掉网络，等于实现一个从未被声明的语义：
 *    调用方读文档以为只限制了文件效果，实际连 DNS 都没了，而故障现场毫无线索。
 * 2. **没有 `--unshare-pid` / `--proc`**。进程可见性同样不在词汇表内（D2/D9）。
 * 3. **没有读限制**。`--ro-bind / /` 是只读地暴露**全盘**——agent 要跑构建、
 *    读依赖、读系统库，读白名单会无穷无尽（D9）。凭证由「凭证永不进入 agent 环境」
 *    解决（D10），不靠读限制。
 *
 * ## 为什么显式放行 `/dev/null`
 *
 * 原生 Linux 通常允许只读根中的设备节点继续接收写入，但 WSL 会把 `/dev` 作为独立挂载
 * 一并变成只读，`cmd > /dev/null` 因而直接失败。策略词汇已经承诺只读模式保留必要写入汇，
 * 所以这里只把 `/dev/null` 重新绑定为设备节点，不放开整个 `/dev`。
 */
import { localeSetenvPairArgs } from '../locale.js';
import {
  deniedWritableRootsFor,
  writableRootsFor,
  type ConfinedArgv,
  type SandboxBackend,
  type SandboxHost,
  type SandboxPolicy,
} from '../sandbox.js';

export const BWRAP_BACKEND_ID = 'bwrap';
export const BWRAP_EXEC_PATH = '/usr/bin/bwrap';

/**
 * 本后端的拒绝方言：写只读绑定返回 EROFS，用户可见文本是 `Read-only file system`。
 * **只此一条**——`Operation not permitted`（Seatbelt/EPERM）与 `Permission denied`
 * （Landlock/EACCES）都不是 bwrap 的只读绑定会产生的文本，写进来就是在声称
 * 一个本后端根本不会产生的拒绝。
 */
const DENIAL_SIGNATURES: readonly string[] = ['Read-only file system'];

/**
 * `bwrap` 自身失败的证据。
 *
 * bubblewrap 的所有致命诊断都走 `die()` / `die_with_error()`，它们统一打
 * `bwrap: ` 前缀并 `exit(1)`——非特权用户命名空间被禁用（`kernel.unprivileged_userns_clone=0`
 * 或较新发行版的 AppArmor 限制）时走的正是这条路，此时载荷**根本没有被 exec**。
 *
 * **退出码闸门刻意留空**：bwrap 自身失败退 1，而载荷正常执行也可能退 1
 * （搜索工具「无匹配」就是 1），这里的退出码几乎不携带信息；声明 `allowedExitCodes: [1]`
 * 会把「bwrap 用别的码失败」漏判成普通任务失败，而 design D7 明确选的是相反那一侧
 * ——宁可误报运行器失败，也不漏判真故障。合取的另一半（`bwrap: ` 必须落在同一行）
 * 始终是必要条件，仅凭非零退出码永远不会被判为运行器失败。
 */
const RUNNER_FAILURE_RULES = [{ fatalSignatures: ['bwrap: '] }] as const;

/**
 * bwrap 按参数出现的**顺序**依次执行挂载操作，顺序不可颠倒：
 * 只读根必须先落地，随后的读写绑定才是「在只读全盘上开的几个口子」。
 *
 * 可写根的构成（含额外可写根与临时区例外）是后端无关的策略语义，只有一份实现；
 * 读 argv 的人第一眼看到的仍是边界本身，语言环境排在它之后。
 */
function buildBindArgs(policy: SandboxPolicy, host: SandboxHost): string[] {
  const args = ['--ro-bind', '/', '/', '--dev-bind', '/dev/null', '/dev/null'];
  for (const root of writableRootsFor(policy, host)) {
    args.push('--bind', root, root);
  }
  /*
   * **禁区排在可写绑定之后**，与只读全盘必须排在最前是同一条理由：bwrap 按顺序执行
   * 挂载，后落地的盖住先落地的。写在前面等于什么都没写——放行整个主目录的那次
   * `--bind` 会把它盖掉，而现象是「命令行里明明有 --ro-bind，日志却照样被删了」。
   */
  for (const root of deniedWritableRootsFor(policy, host)) {
    args.push('--ro-bind', root, root);
  }
  // 语言环境用 bwrap 原生的 `--setenv`：它自己就能设，不必再多依赖一个 `env(1)`
  // （design D6.1）。bwrap 自身的致命行以固定的 `bwrap: ` 前缀开头、不随语言变化，
  // 因此运行器失败判定不依赖这一步；被固定的是**载荷**的 `strerror` 文本，
  // 也就是拒绝方言唯一的来源。
  args.push(...localeSetenvPairArgs());
  // 运行时被 kill -9 时受限进程不该活下来：孤儿沙箱既跑着又没人收，是最难查的一类泄漏。
  args.push('--die-with-parent');
  return args;
}

export interface BwrapBackendOptions {
  readonly host: SandboxHost;
  /** 允许指向别处的 `bwrap`（测试与非常规系统布局）。 */
  readonly execPath?: string | undefined;
}

export function createBwrapBackend(options: BwrapBackendOptions): SandboxBackend {
  const execPath = options.execPath ?? BWRAP_EXEC_PATH;
  const host = options.host;

  return Object.freeze({
    id: BWRAP_BACKEND_ID,

    /**
     * 只回答「本主机是否具备原生条件」。**它不保证限制真的生效**——
     * 非特权用户命名空间被禁用的主机上 `bwrap` 二进制照样在那儿，却一启动就 die。
     * 那种主机只能由功能探针（实际跑一条最小命令，读 `bwrap: ` 前缀的失败证据）
     * 挡下来，绝不能靠内核版本推断（design D8）。
     */
    supports(): boolean {
      return host.platform === 'linux' && host.isExecutable(execPath);
    },

    confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv {
      return {
        backend: BWRAP_BACKEND_ID,
        // `--` 隔开载荷，免得 argv[0] 以 `-` 起头时被 bwrap 的选项解析吃掉。
        argv: [execPath, ...buildBindArgs(policy, host), '--', ...argv],
        // 挂载命名空间由内核强制、随进程树继承，能完整覆盖本词汇表承诺的文件效果。
        enforcement: 'full',
        denialSignatures: DENIAL_SIGNATURES,
        runnerFailureRules: RUNNER_FAILURE_RULES.map((rule) => ({
          fatalSignatures: [...rule.fatalSignatures],
        })),
      };
    },
  });
}
