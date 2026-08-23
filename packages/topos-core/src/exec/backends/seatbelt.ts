/**
 * macOS 后端：Seatbelt（`sandbox-exec`）。
 *
 * 策略经 `-p` **内联**传给 `sandbox-exec`，不落临时策略文件。理由有三：
 *  1. 落文件就要回答「谁删它、什么时候删、崩溃了谁收尸」，而策略里含工作区路径，
 *     残留文件是信息泄漏；
 *  2. 内联的策略与这一次调用一一对应，天然没有跨调用状态（design D4）；
 *  3. 本模块因此完全不碰文件系统，符合本包「只有 store/local 与 node 适配层碰盘」的约束。
 *
 * 策略正文只收窄**文件写效果**：`SandboxMode` 的词汇表只管文件效果，
 * 网络与进程可见性是独立接缝（D2），在这里擅自 deny 会让模式的含义与文档不符。
 *
 * ## 语言环境为什么包在最外层（design D6.1）
 *
 * `sandbox-exec` 没有任何设置环境变量的选项，因此固定语言环境只能靠 `env(1)`
 * 在**外层**包一道：`env LC_ALL=C … sandbox-exec -p … -- 载荷`。包在外层而不是塞进
 * 载荷位置（`sandbox-exec … -- env LC_ALL=C 载荷`），是为了连 `sandbox-exec` 自己的
 * `execvp() of '…' failed: <strerror>` 一起固定——那行诊断正是运行器失败规则要匹配的
 * 对象，它被翻译成中文时，「载荷根本没起来」就再也判不出来了。
 *
 * `env` 在外层意味着它本身不受限，这不构成缺口：它立刻 exec 一个写死路径的
 * `sandbox-exec`，随后整棵进程树都在沙箱内——与 shell 启动受限进程的形态完全一样。
 */
import { POSIX_ENV_EXEC_PATH, localeEnvPrefix } from '../locale.js';
import {
  SandboxError,
  deniedWritableRootsFor,
  writableRootsFor,
  type ConfinedArgv,
  type SandboxBackend,
  type SandboxHost,
  type SandboxPolicy,
} from '../sandbox.js';

export const SEATBELT_BACKEND_ID = 'seatbelt';
export const SEATBELT_EXEC_PATH = '/usr/bin/sandbox-exec';

/**
 * 本后端的拒绝方言：Seatbelt 拦下的写入以 EPERM 返回，用户可见的文本是
 * `Operation not permitted`。**只此一条**——EROFS（bwrap 只读绑定）与
 * EACCES（Landlock）都不是 Seatbelt 会产生的文本，写进来就是在声称
 * 一个本后端根本不会产生的拒绝。
 */
const DENIAL_SIGNATURES: readonly string[] = ['Operation not permitted'];

/**
 * `sandbox-exec` 自身失败的证据（本机实测）：
 *  - 策略语法错误 / 策略文件读不到 → 65（EX_DATAERR）；
 *  - `execvp()` 载荷失败 → 71（EX_OSERR）；
 *  - 用法错误 / 非法选项 → 64（EX_USAGE）。
 * 三种情形的 stderr 都以 `sandbox-exec:` 起头（非法选项时前面带完整路径）。
 *
 * 退出码闸门与致命签名**合取**：载荷自己以 65 退出、或自己打印一行像模像样的
 * 诊断，单独都不足以判为运行器失败。这仍防不住蓄意伪造（stderr 是带内通道，
 * 见 `classify.ts` 的局限说明），但能防住意外碰撞。
 */
const RUNNER_FAILURE_RULES = [
  { allowedExitCodes: [64, 65, 71], fatalSignatures: ['sandbox-exec: '] },
] as const;

/** 只读模式也必须放行的写入汇：否则连把输出丢进 /dev/null 都做不到。 */
const WRITE_SINKS = [
  '(allow file-write* (literal "/dev/null"))',
  '(allow file-write-data (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/tty"))',
  '(allow file-write* (subpath "/dev/fd"))',
];

const BASE_PROFILE = [
  '(version 1)',
  '; 只收窄文件写效果：网络与进程可见性不在 SandboxMode 词汇表内（design D2）。',
  '(allow default)',
  '(deny file-write*)',
  ...WRITE_SINKS,
];

/**
 * 把路径写进 SBPL 字符串字面量。
 *
 * 转义 `\` 与 `"`；含控制字符（换行、NUL 等）时**直接拒绝**而不是想办法编码——
 * 发一份自己都说不准是什么意思的策略出去，是 fail-open。
 */
function quotePath(target: string): string {
  // eslint-disable-next-line no-control-regex -- 就是要挡住控制字符本身
  if (/[\u0000-\u001f\u007f]/.test(target)) {
    throw new SandboxError(
      'INVALID_WORKSPACE_ROOT',
      `路径含控制字符，无法安全写入 Seatbelt 策略：${JSON.stringify(target)}`,
    );
  }
  return `"${target.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

function buildProfile(policy: SandboxPolicy, host: SandboxHost): string {
  // 可写根的构成（含额外可写根与临时区例外）是后端无关的策略语义，只有一份实现。
  const allows = writableRootsFor(policy, host).map(
    (root) => `(allow file-write* (subpath ${quotePath(root)}))`,
  );
  /*
   * **禁区排在 allow 之后**，这一点不是风格问题：SBPL 按顺序求值，最后匹配上的那条
   * 说了算。写在前面等于什么都没写——放行整个主目录的那条会把它盖掉，而现象是
   * 「策略里明明有 deny，日志却照样被删了」。
   */
  const denies = deniedWritableRootsFor(policy, host).map(
    (root) => `(deny file-write* (subpath ${quotePath(root)}))`,
  );
  return [...BASE_PROFILE, ...allows, ...denies, ''].join('\n');
}

export interface SeatbeltBackendOptions {
  readonly host: SandboxHost;
  /** 允许指向别处的 `sandbox-exec`（测试与非常规系统布局）。 */
  readonly execPath?: string | undefined;
  /** 允许指向别处的 `env(1)`（非常规系统布局）。 */
  readonly envExecPath?: string | undefined;
}

export function createSeatbeltBackend(options: SeatbeltBackendOptions): SandboxBackend {
  const execPath = options.execPath ?? SEATBELT_EXEC_PATH;
  const envExecPath = options.envExecPath ?? POSIX_ENV_EXEC_PATH;
  const host = options.host;

  return Object.freeze({
    id: SEATBELT_BACKEND_ID,

    /**
     * 三个条件都必须成立。只看平台是不够的：系统裁剪或未来版本移除 `sandbox-exec`
     * 时，报告「能用」而实际不生效，比报告不可用危险得多。
     *
     * `env(1)` 同样是**原生依赖**而不是锦上添花：固定语言环境是归因成立的前提
     * （D6.1），它缺席时包装出来的命令行根本起不来。而 macOS 上本后端往往是**唯一**
     * 候选、因此跳过功能探测——没有探针会替它发现这件事，只能在这里如实报告。
     */
    supports(): boolean {
      return (
        host.platform === 'darwin' && host.isExecutable(execPath) && host.isExecutable(envExecPath)
      );
    },

    confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv {
      return {
        backend: SEATBELT_BACKEND_ID,
        // `--` 隔开载荷，免得 argv[0] 以 `-` 起头时被 sandbox-exec 的 getopt 吃掉。
        argv: [
          ...localeEnvPrefix(envExecPath),
          execPath,
          '-p',
          buildProfile(policy, host),
          '--',
          ...argv,
        ],
        // Seatbelt 由内核强制、随进程树继承，能完整覆盖本词汇表承诺的文件效果。
        enforcement: 'full',
        denialSignatures: DENIAL_SIGNATURES,
        runnerFailureRules: RUNNER_FAILURE_RULES.map((rule) => ({
          allowedExitCodes: [...rule.allowedExitCodes],
          fatalSignatures: [...rule.fatalSignatures],
        })),
      };
    },
  });
}
