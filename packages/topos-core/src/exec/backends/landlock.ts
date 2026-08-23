/**
 * Linux 后端之一：Landlock（经原生启动器 `topos-landlock`）。
 *
 * 与 bwrap 的区别是机制而非风格：bwrap 靠挂载命名空间重建视图，Landlock 靠
 * **进程自愿加载的 LSM 规则集**，不需要任何命名空间——因此在禁用了非特权用户
 * 命名空间的主机上，它往往是唯一还能用的强制手段。代价是必须有一个在 exec 载荷
 * **之前**调用 `landlock_create_ruleset()` 的原生启动器，而**这个启动器允许缺失**
 * （design Risks）：缺失时 `supports()` 返回 false，本后端不参与探针链，
 * bwrap 路径完全不受影响。
 *
 * ## 启动器的 CLI 契约（本文件是它的唯一真相来源）
 *
 * ```
 * topos-landlock --ro <路径> [--rw <路径>]... [--setenv NAME=VALUE]... -- <载荷 argv...>
 * ```
 *
 * - `--ro` 声明只读可达的根（本接缝不做读限制，恒为 `/`，见 D9）；
 * - `--rw` 声明可写根，可重复；一个都不给即为只读策略；
 * - `--setenv NAME=VALUE` 在**启动器自己的进程**里设置环境变量，可重复。
 *   在自己进程里设而不是只塞给载荷，是为了让启动器自身的 `strerror` 诊断也一并
 *   固定下来（design D6.1）；随后的 `execvp` 天然把它带给载荷。
 *   本接缝恒定注入 `LC_ALL=C` 与 `LC_MESSAGES=C`——整套 stderr 归因建立在英文诊断
 *   之上，中文系统上不注入的话，拒绝方言与致命签名会同时失效。
 * - 写入汇（`/dev/null` 等设备节点）由启动器内置放行，不进 argv：
 *   它与策略无关，放进来只会让每次调用的命令行长出一截噪音。
 * - 启动器**自身**失败时以 `125` 退出（约定俗成的「运行器没起来」码），
 *   并打印 `topos-landlock: ` 前缀的致命行；成功时直接 `execvp` 载荷，
 *   退出码此后完全属于载荷。
 *
 * ## 为什么较旧 ABI 只能报 partial
 *
 * `LANDLOCK_ACCESS_FS_TRUNCATE` 到 ABI 3（Linux 6.2）才有。在 ABI 1 / 2 上，
 * 一个只被授予读权限的文件仍可被 `truncate()` / `open(O_TRUNC)` 清空——
 * 也就是说 `read-only` 承诺的「不改动文件内容」在那些内核上**挡不住**。
 * 这正是 D3 说的「后端只能管住所承诺效果的一个子集」，必须如实报告为 `partial`，
 * 而不是假装三个平台一样安全。
 */
import { localeSetenvAssignmentArgs } from '../locale.js';
import {
  deniedWritableRootsFor,
  isWithinRoot,
  writableRootsFor,
  type ConfinedArgv,
  type SandboxBackend,
  type SandboxHost,
  type SandboxPolicy,
} from '../sandbox.js';

export const LANDLOCK_BACKEND_ID = 'landlock';
export const LANDLOCK_LAUNCHER_PATH = '/usr/local/libexec/topos-landlock';

/** 能完整覆盖本词汇表所承诺文件效果的最低 Landlock ABI（3 起才有截断权限）。 */
export const LANDLOCK_FULL_ENFORCEMENT_ABI = 3;

/** 会导致降级的 ABI 取值。可枚举是关键——良性提示必须按**整行精确相等**登记。 */
const DEGRADED_ABIS = [1, 2] as const;

/**
 * 启动器在较旧 ABI 上**每次执行前**都会打印的良性提示，逐行登记。
 *
 * 这不是「可能出现的一类文本」，而是**穷举的整行**：`classify.ts` 按整行精确相等
 * 剔除它们，用 `includes` 匹配前缀正是 design D6 记录的那次真实误报的做法——
 * 该前缀与致命行的前缀是同一个（见下方 `fatalSignatures`），**共享前缀不是协议**。
 */
export const LANDLOCK_ABI_DEGRADED_LINES: readonly string[] = DEGRADED_ABIS.map(
  (abi) =>
    `topos-landlock: landlock ABI ${abi} is older than ${LANDLOCK_FULL_ENFORCEMENT_ABI}; ` +
    'file truncation is unrestricted, enforcement degraded to partial',
);

/**
 * 本后端的拒绝方言：Landlock 拦下的访问以 EACCES 返回，文本是 `Permission denied`。
 *
 * 刻意**不**收 `Invalid cross-device link`（ABI 1 上跨目录 rename/link 返回的 EXDEV）：
 * 它确实是 Landlock 的一种拒绝，但同样是真实跨设备 rename 的正常报错，
 * 收进来会把普通失败误报成「沙箱挡住了它」。也不收 EROFS / EPERM——
 * 那是 bwrap 与 Seatbelt 的方言，跨后端并集会声称本后端根本不会产生的拒绝。
 */
const DENIAL_SIGNATURES: readonly string[] = ['Permission denied'];

/**
 * 启动器失败的证据：**固定退出码闸门 + 致命签名 + 先剔除的良性整行**，三者合取。
 *
 * 缺了任何一项都会重演 D6 那次故障：良性提示与致命行共享 `topos-landlock: ` 前缀，
 * 若把前缀与任意非零退出码合取，搜索工具「无匹配」的退出码 1 就会被误报成沙箱不可用。
 */
const RUNNER_FAILURE_RULES = [
  {
    allowedExitCodes: [125],
    fatalSignatures: ['topos-landlock: '],
    informationalLines: LANDLOCK_ABI_DEGRADED_LINES,
  },
] as const;

/**
 * **本后端挖不了洞，只能把整个父根收回。**
 *
 * Landlock 的规则集是**授权的并集**：对一个路径的访问，只要存在一条覆盖它并授予该
 * 权限的 `path_beneath` 规则就放行。因此 `--rw $HOME` 之后再声明 `--ro $HOME/.topos`
 * 收不回任何东西——那条 rw 规则仍然覆盖着它。Seatbelt 的 `deny`、bwrap 的后置
 * `--ro-bind` 各自靠"后写的赢"做得到，这里没有对应的东西。
 *
 * 于是取舍摆在明面上：**内部含禁区的可写根整个不放行**。后果是功能退化——把主目录
 * 放进可写集合的部署，在 Landlock 机器上仍然只有工作区与临时区可写；而另一条路
 * （照放不误、假装挖了洞）是把会话日志这条审计链静默交出去，那是不可接受的。
 */
function writableRootsWithoutHoles(policy: SandboxPolicy, host: SandboxHost): readonly string[] {
  const denied = deniedWritableRootsFor(policy, host);
  return writableRootsFor(policy, host).filter(
    (root) => !denied.some((hole) => isWithinRoot(hole, root)),
  );
}

function buildPolicyArgs(policy: SandboxPolicy, host: SandboxHost): string[] {
  // 读根恒为 `/`：词汇表里没有描述读限制的模式（D9），这一项与策略无关但必须显式。
  const args = ['--ro', '/'];
  // 可写根的构成（含额外可写根与临时区例外）是后端无关的策略语义，只有一份实现。
  for (const root of writableRootsWithoutHoles(policy, host)) {
    args.push('--rw', root);
  }
  args.push(...localeSetenvAssignmentArgs());
  return args;
}

export interface LandlockBackendOptions {
  readonly host: SandboxHost;
  /** 允许指向别处的启动器（测试与非常规安装布局）。 */
  readonly execPath?: string | undefined;
  /**
   * 本机 Landlock ABI 版本。
   *
   * **省略即「未知」，未知一律报 `partial`**：ABI 只能由启动器自己在内核里问出来
   * （`landlock_create_ruleset(NULL, 0, LANDLOCK_CREATE_RULESET_VERSION)`），
   * 没有任何 `/proc` 条目或内核版本号能替代它——而按版本号推断正是 D8 禁止的做法。
   * 拿不到证据就不许声称 `full`：把 `partial` 当 `full` 报，会让要求绝对边界的
   * 调用方在挡不住 truncate 的内核上照常执行。
   */
  readonly abi?: number | undefined;
}

function resolveEnforcement(abi: number | undefined): ConfinedArgv['enforcement'] {
  return abi !== undefined && abi >= LANDLOCK_FULL_ENFORCEMENT_ABI ? 'full' : 'partial';
}

export function createLandlockBackend(options: LandlockBackendOptions): SandboxBackend {
  const execPath = options.execPath ?? LANDLOCK_LAUNCHER_PATH;
  const host = options.host;
  const enforcement = resolveEnforcement(options.abi);

  return Object.freeze({
    id: LANDLOCK_BACKEND_ID,

    /**
     * 启动器缺失是**预期内**的部署形态（原生扩展未随包分发、或被裁剪掉）：
     * 此时安静地退出候选链即可，既不崩溃也不谎称可用。
     *
     * 反过来，启动器在场**不等于**限制能生效：内核没编进 Landlock、或没把它列进
     * 启用的 LSM 里时，启动器会以 125 加致命行失败。那种主机只能由功能探针挡下
     * （design D8），`supports()` 从来不承担这个判断。
     */
    supports(): boolean {
      return host.platform === 'linux' && host.isExecutable(execPath);
    },

    confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv {
      return {
        backend: LANDLOCK_BACKEND_ID,
        argv: [execPath, ...buildPolicyArgs(policy, host), '--', ...argv],
        enforcement,
        denialSignatures: DENIAL_SIGNATURES,
        runnerFailureRules: RUNNER_FAILURE_RULES.map((rule) => ({
          allowedExitCodes: [...rule.allowedExitCodes],
          fatalSignatures: [...rule.fatalSignatures],
          informationalLines: [...rule.informationalLines],
        })),
      };
    },
  });
}
