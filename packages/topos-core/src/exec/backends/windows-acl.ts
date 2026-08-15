/**
 * Windows 后端：受限令牌（restricted token）+ 工作区目录授权。
 *
 * ## 这个后端能做什么、不能做什么（design D3 / D9，如实记录，不粉饰）
 *
 * 它**永远报告 `partial`**，不是保守，是事实：
 *
 *  1. **Everyone / Users 的既有授权**。受限令牌把进程令牌里的组 SID 变成
 *     「仅用于拒绝」，再用受限 SID 列表做二次访问检查。可 `Everyone` 通常必须留在
 *     受限列表里（去掉它，进程连自己的可执行文件与系统 DLL 都读不到），于是
 *     **任何已经给 Everyone / Users 授了写权限的对象仍然可写**——`C:\Windows\Temp`、
 *     部分安装目录、部分共享盘就属于这一类。「工作区之外一律不可写」在 Windows 上
 *     因此只是**多数情况成立**，不是绝对边界。
 *  2. **硬链接**。Windows 的安全描述符挂在**文件本身**（MFT 记录）上，由该文件的
 *     所有硬链接共享；ACL 走的是身份，不是路径。给工作区树授权时，工作区内一个
 *     指向外部文件的硬链接会让**同一份安全描述符**被改到，那个文件于是从它工作区
 *     之外的名字也变得可写。目录级授权表达不了「按路径」的意图——这是机制层面的
 *     错配，不是实现没写好。
 *  3. **读取不受限、出站网络不受限**（`SandboxMode` 词汇表本来就只管文件写效果，
 *     见 D2/D9）；提权只挡住一部分（受限令牌去掉了 Administrators 的可用性，
 *     但对本地提权链路谈不上完备）。
 *
 * 需要绝对边界的调用方 MUST NOT 把 `partial` 当 `full`——这句话是 D3 的原话，
 * 在 Windows 上它有具体所指，就是上面这三条。
 *
 * ## 语言环境只能固定住一半（design D6.1）
 *
 * 启动器契约里有 `--setenv NAME=VALUE`，本后端恒定注入 `LC_ALL=C` / `LC_MESSAGES=C`。
 * 它管得住走 CRT 的工具（git、python 之类的 `strerror(EACCES)` = `Permission denied`），
 * **管不住 Win32 自己的错误文本**：`Access is denied.` 来自系统的消息表，随 OS 的界面
 * 语言走，与任何环境变量无关。因此在非英文 Windows 上，本后端的方言只有 CRT 那一支
 * 稳定命中。这条限制必须写在文档里（README 能力矩阵），不能让读的人以为注入了
 * 语言环境就万事大吉。
 *
 * ## 原生扩展缺失时的行为
 *
 * 受限令牌要调 `CreateRestrictedToken` / `CreateProcessAsUser`，Node 内建做不到，
 * 必须有一个原生启动器（约定名 `topos-confine.exe`）。**它缺席时本后端报告不可用**，
 * 于是链上没有候选，`confine` 抛 `SANDBOX_UNAVAILABLE`（D7 的 fail-closed）。
 * 想在这种主机上跑，只能由**部署方显式**把模式解析成 `danger-full-access` 从而
 * 根本不走本接缝——不存在「后端悄悄放行」这条路。
 *
 * 启动器路径不猜：由部署方显式配置（见 `src/node/windows-launcher.ts`）。
 * 到 `PATH` 里找一个叫 `topos-confine.exe` 的东西，等于把沙箱的信任根交给
 * 任何能写 `PATH` 的人。
 */
import { localeSetenvAssignmentArgs } from '../locale.js';
import {
  SandboxError,
  writableRootsFor,
  type ConfinedArgv,
  type SandboxBackend,
  type SandboxHost,
  type SandboxPolicy,
} from '../sandbox.js';

export const WINDOWS_ACL_BACKEND_ID = 'windows-acl';

/** 原生受限令牌启动器的约定文件名。**只用于文档与部署说明，不用于路径搜索。** */
export const WINDOWS_CONFINE_LAUNCHER_NAME = 'topos-confine.exe';

/**
 * 本后端的拒绝方言：受限令牌挡下的写入以 `ERROR_ACCESS_DENIED`(5) 返回。
 * 用户可见文本取决于是谁在打印——
 *  - `cmd.exe` / 大多数 Win32 工具：`Access is denied.`
 *  - .NET 运行时：`UnauthorizedAccessException`
 *  - msvcrt/ucrt 移植过来的工具（git、python）：`strerror(EACCES)` = `Permission denied`
 *
 * 这三条**都是 Windows 自己的方言**，不是跨后端并集：Seatbelt 的
 * `Operation not permitted`(EPERM) 与 bwrap 只读绑定的 `Read-only file system`(EROFS)
 * 都不会出现在这里，写进来就是在声称一个本后端根本不会产生的拒绝。
 */
const DENIAL_SIGNATURES: readonly string[] = [
  'Access is denied.',
  'UnauthorizedAccessException',
  'Permission denied',
];

/**
 * 启动器**每次**都会打的一行良性提示。
 *
 * 它故意与致命行共用 `topos-confine: ` 前缀（诊断可读性），因此必须登记为
 * informational 整行——否则一次正常执行只要退出码撞上闸门，就会被误报成沙箱故障。
 * 这正是 design D6 记录的那次真实故障的形状。**按未经修剪的整行精确相等比较**。
 */
const LAUNCHER_NOTICE = 'topos-confine: enforcement=partial (Everyone SID grants remain effective)';

/**
 * 启动器自身失败的证据：建不出受限令牌、授权 ACL 失败、CreateProcessAsUser 失败，
 * 一律打 `topos-confine: ` 前缀的一行并以 125 退出（该码被 shell 与 CI 广泛
 * 视作「命令没能执行」，且不与常见载荷退出码撞车）。
 *
 * 退出码闸门与致命签名**合取**，且先剔除良性整行。这仍防不住蓄意伪造
 * （stderr 是带内通道，见 `classify.ts` 的局限说明），但能防住意外碰撞。
 */
const RUNNER_FAILURE_RULES = [
  {
    allowedExitCodes: [125],
    fatalSignatures: ['topos-confine: '],
    informationalLines: [LAUNCHER_NOTICE],
  },
] as const;

/**
 * 校验一个要写进启动器命令行的路径。
 *
 * Windows 的进程命令行是**一个字符串**，由被调方自己拆——含 `"` 的路径能把参数
 * 边界改掉，那是命令行注入而不是路径问题；控制字符同理。发一份自己都说不准是
 * 什么意思的授权表出去，是 fail-open，所以直接拒绝而不是想办法转义。
 */
function assertLauncherPath(target: string): string {
  // eslint-disable-next-line no-control-regex -- 就是要挡住控制字符本身
  if (/["\u0000-\u001f\u007f]/.test(target)) {
    throw new SandboxError(
      'INVALID_WORKSPACE_ROOT',
      `路径含引号或控制字符，无法安全写入受限令牌启动器的命令行：${JSON.stringify(target)}`,
    );
  }
  return target;
}

export interface WindowsAclBackendOptions {
  readonly host: SandboxHost;
  /**
   * 原生受限令牌启动器的绝对路径。**没有缺省值**：缺省一个路径等于替部署方
   * 选定信任根。未配置即视为原生扩展缺失，本后端报告不可用。
   */
  readonly launcherPath?: string | undefined;
}

export function createWindowsAclBackend(options: WindowsAclBackendOptions): SandboxBackend {
  const { host, launcherPath } = options;

  return Object.freeze({
    id: WINDOWS_ACL_BACKEND_ID,

    /**
     * 三个条件缺一不可：平台是 Windows、部署方配了启动器、那个路径真的可执行。
     * 只看平台会在没有原生扩展的主机上报告「能用」——那比报告不可用危险得多。
     */
    supports(): boolean {
      return (
        host.platform === 'win32' && launcherPath !== undefined && host.isExecutable(launcherPath)
      );
    },

    confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv {
      if (launcherPath === undefined) {
        // 直接调用（跳过 `supports()`）时也必须 fail-closed：这里返回一条
        // 程序名为空的命令行同样是错的，但错得更晚、更难查。
        throw new SandboxError(
          'SANDBOX_UNAVAILABLE',
          '未配置原生受限令牌启动器：本主机上的 Windows 后端不可用；' +
            '要以不受限方式运行，必须由部署方显式选择 danger-full-access 并跳过本接缝。',
        );
      }
      // 可写根的构成（含额外可写根与临时区例外）是后端无关的策略语义，只有一份实现。
      const grants = writableRootsFor(policy, host).flatMap((root) => [
        '--grant-write',
        assertLauncherPath(root),
      ]);

      return {
        backend: WINDOWS_ACL_BACKEND_ID,
        argv: [
          launcherPath,
          '--restricted-token',
          '--deny-write-default',
          ...grants,
          ...localeSetenvAssignmentArgs(),
          // `--` 隔开载荷：argv[0] 以 `-` 起头时不该被启动器的选项解析吃掉。
          '--',
          ...argv,
        ],
        // **恒为 partial**：Everyone 既有授权与硬链接管不住，见文件头。
        enforcement: 'partial',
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
