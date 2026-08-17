/**
 * Windows 后端：受限令牌（restricted token）+ 工作区目录授权。
 *
 * ## 启动器不是我们自己写的（`topos-windows-runnable` D-W6）
 *
 * 受限令牌要调 `CreateRestrictedToken` / `CreateProcessAsUser`，Node 内建做不到。
 * 本后端消费的是 **`@deepseek-ai/dsh-sandbox-windows-acl` 的 runner**（MIT，
 * DeepSeek Harness 的一个包）：它用 koffi 从 Node 直接发这些调用，因此启动器是一个
 * Node 脚本而不是我们要自己维护的原生二进制——桌面端本来就捆了 Node，命令行本来就
 * 跑在 Node 上。
 *
 * 依赖别人的实现而不是照抄 2500 行 Win32 代码，理由是**我们验证不了它**：这套东西的
 * 正确性只在真 Windows 上现形，而那里的每一个常量（结构体偏移、SID 形态、
 * `0xC0000142` 那类失败）都要拿头文件对过。抄一份的下场是拥有一份自己没能力体检的
 * 安全代码。
 *
 * 它自身也是一次移植（`huoyaoyuan/windows-acl-restrict-poc`），且移植时**修掉了
 * POC 的 fail-open**：原 POC 不检查任何返回值，`CreateRestrictedToken` 失败时会拿
 * 完整令牌把子进程照跑不误。
 *
 * ## 这个后端能做什么、不能做什么（design D3 / D9，如实记录，不粉饰）
 *
 * 它**永远报告 `partial`**，不是保守，是事实：
 *
 *  1. **Everyone 的既有授权**。受限 SID 列表里**必须**保留 logon SID 与 `Everyone`：
 *     拿掉 `Everyone`，子进程在早期 DLL 初始化就死（`0xC0000142`），CNG 还会让
 *     PowerShell 崩（`0xE0434352`）。于是任何已经给 Everyone 授了写权限的对象仍然
 *     可写——`C:\Windows\Temp`、部分安装目录、部分共享盘就属于这一类。
 *  2. **硬链接**。Windows 的安全描述符挂在**文件本身**上，由该文件的所有硬链接共享；
 *     ACL 走的是身份，不是路径。目录级授权表达不了「按路径」的意图——这是机制层面的
 *     错配，不是实现没写好。而拒绝所有多链接文件不可行：pnpm 的内容寻址库就是硬链接。
 *  3. **读取不受限、出站网络不受限**。`WRITE_RESTRICTED` 只与写访问求交。
 *
 * 需要绝对边界的调用方 MUST NOT 把 `partial` 当 `full`。
 *
 * ## 两条要写进产品文档的契约（不是缺陷，是代价）
 *
 *  - **WMI / CIM 在受限模式下不可用**：受限列表里没有 `Authenticated Users`
 *    （放进去会让 `C:\` 根建树那条逃逸重新打开），代价是 WMI 命名空间检查失败
 *    （`0x80041003`），CIM cmdlet 与 `Get-ComputerInfo` 用不了。
 *  - **控制台隔离做不到**：受限令牌下带 `CREATE_NO_WINDOW` / `CREATE_NEW_CONSOLE`
 *    的子进程在 DLL 初始化就死。子进程因此与宿主共用控制台；stdio 走管道不受影响。
 *
 * ## 语言环境由**环境表**带，不再由 argv 注入（本轮改）
 *
 * 上一版在 argv 里发 `--setenv LC_ALL=C`。这个 runner 没有那个选项——它把自己的环境
 * 原样传给子进程。因此 `LC_ALL` / `LC_MESSAGES` 改由 `buildAgentProcessEnv` 放进
 * 交给运行器的那张表里，效果相同，且少一处方言。
 *
 * 它管得住走 CRT 的工具，**管不住 Win32 自己的错误文本**：`Access is denied.` 来自
 * 系统消息表，随 OS 界面语言走。非英文 Windows 上只有 CRT 那一支稳定命中。
 */
import {
  SandboxError,
  writableRootsFor,
  type ConfinedArgv,
  type SandboxBackend,
  type SandboxHost,
  type SandboxPolicy,
} from '../sandbox.js';

export const WINDOWS_ACL_BACKEND_ID = 'windows-acl';

/**
 * 本后端的拒绝方言。
 *
 * 前两条来自 .NET / PowerShell——**Windows 上的命令工具就是 PowerShell**
 * （`topos-windows-runnable` D-W1），所以它的措辞是主力：它说的是
 * `Access to the path 'C:\x' is denied.`，与 Win32 自己那句 `Access is denied.`
 * **不是同一个字符串**，只登记后者会漏掉绝大多数真实拒绝。
 *
 * 三条**都是 Windows 自己的方言**，不是跨后端并集：Seatbelt 的
 * `Operation not permitted` 与 bwrap 的 `Read-only file system` 不会出现在这里。
 */
const DENIAL_SIGNATURES: readonly string[] = [
  'Access to the path',
  'UnauthorizedAccessException',
  'Access is denied.',
  'Permission denied',
];

/**
 * 启动器自身失败的证据：建不出受限令牌、授权失败、`CreateProcessAsUser` 失败、
 * 参数不合法，一律打 `windows-acl-run: ` 前缀的一行并以 **127** 退出。
 *
 * 前缀与退出码都是**被消费的那个 runner 的契约**，不是我们起的名字——照抄它，
 * 而不是让它迁就我们，理由与 D6 一致：这个字符串必须与真正打印它的那份代码同源。
 *
 * 退出码闸门与致命签名**合取**，这在这里有具体用途：runner 的清理失败也打同一个前缀
 * （`windows-acl-run: cleanup: …`），而那时进程以**载荷的**退出码收场，多数情况下
 * 闸门不过、不会被误判成「命令没执行」。
 *
 * **但「多数」不是「不会」**——一份独立评审实测证伪了本注释原来的说法：载荷自己
 * 的退出码恰好是 127（那是 shell 里「命令找不到」的常见码，PowerShell 原样透传
 * 原生退出码）时，清理失败的那一行 + 127 会合取成立，一次本该继续的运行被判成
 * `never-ran` 而终止。合取只是把误判的概率压小，没有消灭它。
 *
 * 真要根治得让 runner 侧把清理失败与启动失败分成两个前缀——那是上游的事。
 * 在此之前如实记着：**这条误判是已知的、可复现的**。
 *
 * 成功路径**一行都不打**，因此没有良性整行要剔除（D6 那条规矩在此后端上无事可做，
 * 但规则字段保留——换一个会打提示的 runner 时它就要用上了）。
 */
const RUNNER_FAILURE_RULES = [
  {
    allowedExitCodes: [127],
    fatalSignatures: ['windows-acl-run: '],
    informationalLines: [] as readonly string[],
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
   * 启动器的 argv 前缀，形如 `[<node.exe>, <runner.js>]`。**没有缺省值**：
   * 缺省一个路径等于替部署方选定信任根。未配置即视为原生扩展缺失，本后端报告不可用。
   *
   * 是 argv 而不是单条路径，因为这个 runner 是一个 Node 脚本——「用哪一份 Node 跑它」
   * 同样是部署事实（桌面端捆的那份与 `PATH` 里的那份可以不是一个）。
   */
  readonly launcherArgv?: readonly string[] | undefined;
}

/** 受限进程的临时区根。**取第一个**：runner 会在它下面开一个随机私有子目录。 */
function tempRootOf(host: SandboxHost): string {
  const root = host.tempDirs[0];
  if (root === undefined || root === '') {
    throw new SandboxError(
      'INVALID_WRITABLE_ROOT',
      '本主机没有可用的临时区：受限令牌启动器要一个临时区根，' +
        '它会在下面开一个**本次专用**的私有子目录（环境临时区根本身从不被授权）。',
    );
  }
  return root;
}

export function createWindowsAclBackend(options: WindowsAclBackendOptions): SandboxBackend {
  const { host, launcherArgv } = options;

  return Object.freeze({
    id: WINDOWS_ACL_BACKEND_ID,

    /**
     * 平台是 Windows、部署方配了启动器、**而且那条 argv 的每一项都真的在**。
     *
     * 「每一项」这三个字是被评审抓出来的：`argv[0]` 是 `process.execPath`，它永远
     * 存在，只查它等于只查「本机有没有 node」。runner 脚本配错或安装树被裁过时，
     * 后端会谎报可用，`node <不存在的>.js` 打 `Cannot find module` 并退出 **1**
     * ——而失败规则是「退出码 127 ∧ `windows-acl-run: ` 前缀」的合取，闸门不过，
     * 于是归因成 `ordinary`：**模型被告知「你的命令失败了」，真相是沙箱压根没起来。**
     *
     * 那不是放行（载荷确实没跑），但它把 fail-closed 唯一的可观测出口堵死了。
     */
    supports(): boolean {
      if (host.platform !== 'win32' || launcherArgv === undefined || launcherArgv.length < 2) {
        return false;
      }
      return launcherArgv.every((part) => part !== '' && host.isExecutable(part));
    },

    confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv {
      if (launcherArgv === undefined || launcherArgv.length === 0) {
        // 直接调用（跳过 `supports()`）时也必须 fail-closed。
        throw new SandboxError(
          'SANDBOX_UNAVAILABLE',
          '未配置原生受限令牌启动器：本主机上的 Windows 后端不可用；' +
            '要以不受限方式运行，必须由部署方显式选择 danger-full-access 并跳过本接缝。',
        );
      }
      /*
       * **额外可写根表达不出来**。被消费的 runner 的命令行只有一个 `--workspace`，
       * 它的库层虽然支持多个目录，但那条路没有从命令行接出来。
       *
       * 静默丢掉是最坏的选择：调用方以为授了权，子进程的写入却在一个看不出原因的
       * 地方失败。因此这里**当场拒绝**——本机上表达不了的策略，不许假装表达了。
       */
      const extras = writableRootsFor(policy, host).filter(
        (root) => root !== policy.workspaceRoot && !host.tempDirs.includes(root),
      );
      if (extras.length > 0) {
        throw new SandboxError(
          'INVALID_WRITABLE_ROOT',
          `本后端表达不了工作区之外的额外可写根（${extras.join('、')}）：` +
            '受限令牌启动器的命令行只接受一个工作区。静默丢掉会让调用方以为授了权。',
        );
      }

      return {
        backend: WINDOWS_ACL_BACKEND_ID,
        argv: [
          ...launcherArgv,
          '--mode',
          policy.mode,
          '--workspace',
          assertLauncherPath(policy.workspaceRoot),
          // 临时区给的是**根**，不是授权目标：runner 在它下面开一个本次专用的私有
          // 子目录、派生一个可撤销的 SID、并把子进程的 TMP / TEMP 改写过去。
          '--temp',
          assertLauncherPath(tempRootOf(host)),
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
