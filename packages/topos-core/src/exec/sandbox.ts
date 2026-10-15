/**
 * 进程级沙箱接缝的**定义**（design `topos-sandbox` D2 / D3 / D4 / D5 / D7）。
 *
 * 只有类型、错误与一个把候选后端串起来的薄壳；具体后端在 `backends/` 下，
 * 由组合根挑选并装配。
 *
 * 三条不可动摇的前提，写在这里是因为后来者最容易在这三处犯错：
 *
 *  1. **不做命令文本的风险分类**。`rm -rf /` 能写成 `r''m -rf /`、
 *     `$(echo cm0=|base64 -d) -rf /`、`python -c "..."`，静态匹配必然被绕过，
 *     而绕过者可能是被提示注入控制的模型。安全边界由沙箱强制，审批挂在
 *     可枚举、不可绕过的边界穿越点上（design D1）。本文件因此**没有**任何
 *     试图理解命令意图的代码，将来也不该有。
 *  2. **模式词汇表只管文件效果**。网络与进程可见性是独立接缝，不并进来（D2）。
 *  3. **fail-closed**。无可用后端时抛错，绝不把原 argv 原样还回去——
 *     对一个需要限制的策略，静默的不受限透传永远非法（D7）。
 */
import path from 'node:path';

import { containsPath, normalizeLexically } from '../scope/paths.js';
import type { SessionId } from '../session/types.js';

import { reportSandboxSelection, type SandboxTelemetrySink } from './telemetry.js';

/**
 * 受限进程的文件效果策略。
 *
 * - `read-only`：只放行必需的写入汇（如 `/dev/null`）；
 * - `workspace-write`：另外放行工作区与后端约定的临时区；
 * - `danger-full-access`：完全不受限——**它的消费者根本不调用本接缝**。
 */
export const SANDBOX_MODES = ['read-only', 'workspace-write', 'danger-full-access'] as const;
export type SandboxMode = (typeof SANDBOX_MODES)[number];

/** 不受限模式的字面量。绕过必须是调用方的一条显式分支，不是 provider 内部的条件判断。 */
export const UNRESTRICTED_SANDBOX_MODE = 'danger-full-access';

/** 能进入 provider 的模式。`danger-full-access` 在**类型层**就被排除在外。 */
export const CONFINED_SANDBOX_MODES = ['read-only', 'workspace-write'] as const;
export type ConfinedSandboxMode = Exclude<SandboxMode, typeof UNRESTRICTED_SANDBOX_MODE>;

/**
 * 执行完整性：**被报告的事实，不是假设**（D3）。
 *
 * `partial` 表示当前后端或较旧的内核 ABI 只能管住所承诺效果的一个子集。
 * 需要绝对边界的调用方 MUST NOT 把它当作 `full`。
 */
export const SANDBOX_ENFORCEMENTS = ['full', 'partial'] as const;
export type SandboxEnforcement = (typeof SANDBOX_ENFORCEMENTS)[number];

/**
 * 一次执行的策略。**每次调用携带，不固定在 provider 上**（D4）：
 * 两个消费者可能在同一瞬间要不同的边界，而一次批准后的提权重试
 * 就是一次策略更宽的新调用。
 */
export interface SandboxExecutionPolicy {
  readonly mode: SandboxMode;
  /** 已按「先 realpath 再词法规范化」解析过的绝对路径（见 `policy.ts`）。 */
  readonly workspaceRoot: string;
  /**
   * 模式之外**额外**放行的可写根（design D2）。
   *
   * 存在的理由很具体：受限子代理需要**它自己的状态目录**可写。这件事只能由策略
   * 显式声明——靠 `sessionId` 让后端自己推断是不可能的，一个 id 告诉不了后端该放行
   * 哪个目录，而「后端自己去猜」是一条谁都审不动的放宽路径。
   *
   * **`read-only` 下同样生效**，这是刻意的：否则「除自己的状态目录外什么都不能写」
   * 这条最紧的策略根本表达不出来，调用方只能退而求其次用 `workspace-write`——
   * 那会连整个工作区与临时区一起放行，比放行一个目录宽得多。模式描述的是**缺省**
   * 的可写集合，额外根是在它之上**逐条列名**的补充，两者都出现在遥测里。
   *
   * 每一项都必须与 `workspaceRoot` 同等待遇：**先 realpath 再词法规范化**
   * （`resolveSandboxPolicy` 会做），否则含 `symlink/..` 的状态目录会被解析成
   * 错误的目录，形成绕过。
   */
  readonly extraWritableRoots?: readonly string[] | undefined;
  /**
   * `extraWritableRoots` 中必须始终严格位于工作区内的那一部分。
   *
   * owner 声明的派生运行落点走这一格；平台缺省根与其他普通额外根不走。保留来源是
   * 必需的：目录在装配后仍可能被替换成软链，最终授权前必须只重验这部分根，而不能把
   * `$HOME` 一类本来就在工作区外的合法根一并收掉。
   */
  readonly workspaceConstrainedWritableRoots?: readonly string[] | undefined;
  /** owner 落点被创建时冻结的 canonical 工作区身份。 */
  readonly workspaceConstrainedRootIdentity?: string | undefined;
  /**
   * **可写根内部挖掉的洞**：即使落在某个可写根之下也不许写。
   *
   * 它为一件具体的事而存在：部署方把整个用户主目录放进可写集合之后，`~/.topos`
   * 也跟着进去了——而那里面躺着会话日志（审计链）、捆绑的 Node、插件产物与明文
   * 配置。工具面早有一道 `assertRuntimeWriteAccess` 拦着 `Write`/`Edit`，但 `Bash`
   * 那条路此前只靠"不在可写根里"来拦，一旦父目录被放行就什么都不剩了。
   *
   * **这不是"再来一个 extraWritableRoots 的反面"那么简单**——三个后端对它的支持
   * 并不齐平，因此它的语义写死为「**能挖就挖，挖不动就把整个父根收回**」：
   *
   * - Seatbelt：`(deny file-write* (subpath …))` 排在 allow 之后，后写的赢 → 真挖洞；
   * - bwrap：`--ro-bind` 排在 `--bind` 之后，后绑定的赢 → 真挖洞；
   * - Landlock：**做不到**。它的规则是授权的并集，给了父目录 rw 就再也收不回来。
   *   那个后端因此把"内部含禁区"的可写根整个剔除（见 `landlock.ts`）——功能退化，
   *   但绝不静默地把审计链交出去。
   *
   * 每一项同样要「先 realpath 再词法规范化」，理由与 `extraWritableRoots` 一字不差。
   */
  readonly deniedWritableRoots?: readonly string[] | undefined;
  /** 只用于遥测归因，**不参与策略生成**（design D2）。 */
  readonly sessionId?: SessionId | undefined;
}

/** 收窄后的策略：能进入 provider 的只有这一种。 */
export interface SandboxPolicy extends SandboxExecutionPolicy {
  readonly mode: ConfinedSandboxMode;
}

/**
 * 运行器**启动失败**的结构化证据（D6）。
 *
 * 判定顺序由 `classify.ts` 实现，这里只是规则的载体。三个字段缺一不可地表达
 * 「多个独立证据的合取」：共享前缀不是协议，仅凭非零退出码更不是。
 */
export interface RunnerFailureRule {
  /** 退出码闸门。缺省退化为「非零即可」，但致命签名始终是必要条件。 */
  readonly allowedExitCodes?: readonly number[] | undefined;
  /** 必须落在**同一行** stderr 内的致命片段。 */
  readonly fatalSignatures: readonly string[];
  /** 先按**整行精确相等**剔除的良性提示。 */
  readonly informationalLines?: readonly string[] | undefined;
}

/** 包装结果。调用方拿它自己 spawn——接缝不代为启动进程（D5）。 */
export interface ConfinedArgv {
  /** 实际选中的后端 id，出现在诊断与遥测里。 */
  readonly backend: string;
  readonly argv: readonly string[];
  readonly enforcement: SandboxEnforcement;
  /**
   * **本后端**的拒绝方言：bwrap 只读绑定产生 EROFS 文本，Landlock 产生 EACCES，
   * Seatbelt 产生 EPERM。只匹配当前后端的方言，不用跨后端并集——
   * 并集会声称某个后端根本不会产生的拒绝。
   */
  readonly denialSignatures: readonly string[];
  readonly runnerFailureRules: readonly RunnerFailureRule[];
}

/**
 * 后端探测所需的宿主事实。做成端口而不是直接读 `node:fs` / `process`：
 * 本包 ESLint 禁止 `src/` 下 import `node:fs`，且替身化的宿主让「这台机器没有
 * Seatbelt」这类分支在单测里可确定地复现。生产实现见 `src/node/sandbox-host.ts`。
 */
export interface SandboxHost {
  readonly platform: string;
  /** 已按文件系统语义解析过的临时区（`workspace-write` 会放行它们）。 */
  readonly tempDirs: readonly string[];
  /** 该绝对路径是否存在且可执行。 */
  isExecutable(file: string): boolean;
}

/**
 * 一个具体后端。
 *
 * `supports()` 只回答「本主机是否具备该后端所需的原生条件」，**不代表限制一定生效**——
 * 真正执行一个最小命令去验证的功能探针是后续阶段的事（D8），它会包在这层之上。
 */
export interface SandboxBackend {
  readonly id: string;
  supports(): boolean;
  confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv;
}

/** 接缝本身：消费者只见得到这一个方法。 */
export interface SandboxSeam {
  confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv;
}

export const SANDBOX_ERROR_CODES = [
  /** 本主机上没有任何可用后端。fail-closed 的终点。 */
  'SANDBOX_UNAVAILABLE',
  /** 策略是不受限模式，它根本不该进到 provider 里来。 */
  'SANDBOX_MODE_NOT_CONFINABLE',
  /** 命令行数组为空或含空程序名。 */
  'INVALID_ARGV',
  /** 工作区根不是已解析的绝对路径，或含无法安全写进后端策略的字符。 */
  'INVALID_WORKSPACE_ROOT',
  /** 额外可写根不是已解析的绝对路径，或宽到让模式失去意义（如文件系统根）。 */
  'INVALID_WRITABLE_ROOT',
] as const;

export type SandboxErrorCode = (typeof SANDBOX_ERROR_CODES)[number];

export class SandboxError extends Error {
  readonly code: SandboxErrorCode;

  constructor(code: SandboxErrorCode, message: string) {
    super(message);
    this.name = 'SandboxError';
    this.code = code;
  }
}

export class SandboxUnavailableError extends SandboxError {
  /** 试过哪些后端。空数组表示这个平台上根本没有候选。 */
  readonly attempted: readonly string[];

  constructor(attempted: readonly string[]) {
    super(
      'SANDBOX_UNAVAILABLE',
      `本主机上没有可用的沙箱后端（试过：${attempted.length === 0 ? '无候选' : attempted.join(', ')}）。` +
        '对一个需要限制的策略，静默地按不受限方式执行是非法的；' +
        '要以不受限方式运行，必须由部署方显式选择 danger-full-access 并跳过本接缝。',
    );
    this.name = 'SandboxUnavailableError';
    this.attempted = attempted;
  }
}

export function isSandboxError(value: unknown, code?: SandboxErrorCode): value is SandboxError {
  if (!(value instanceof SandboxError)) {
    return false;
  }
  return code === undefined || value.code === code;
}

export function isConfinedMode(mode: SandboxMode): mode is ConfinedSandboxMode {
  return mode !== UNRESTRICTED_SANDBOX_MODE;
}

/**
 * 这份策略受不受限——**类型层收窄的那一半**。
 *
 * 与 {@link assertConfinedPolicy} 分工明确：那个是**断言**（不受限就抛，且顺带校验
 * 根已解析），本函数是**谓词**，给的是「那就走另一条路」而不是「出错了」。工具面的
 * 写入闸要的正是后者：`danger-full-access` 不是错误，它是一条显式分支
 * （`topos-sandbox` D2），而分支之后要拿 {@link writableRootsFor} 算可写根，那个函数
 * 在类型上只收受限策略。
 *
 * **它只看模式**，与 `isConfinedMode` 一样——「根是不是已解析」由 `assertConfinedPolicy`
 * 在真正进接缝时验，不在这里重复一遍。
 */
export function isConfinedPolicy(policy: SandboxExecutionPolicy): policy is SandboxPolicy {
  return isConfinedMode(policy.mode);
}

/**
 * 运行时断言：把一个来路不明的策略收窄成能进 provider 的策略。
 *
 * 类型层已经挡住了 `danger-full-access`，这里再挡一次，因为**策略常常来自 JSON
 * 或环境变量**，那些地方类型系统一点忙都帮不上。同时校验工作区根确实是
 * 「已解析的绝对路径」——收到一个含 `..` 的根意味着调用方跳过了 `resolveSandboxPolicy`，
 * 而那正是软链越狱的形态。
 *
 * **额外可写根同等待遇**，且多一条：不得是文件系统根。它们是在既有边界上逐条开的
 * 口子，一个没检查的口子和没有边界是一回事。
 */
export function assertConfinedPolicy(policy: SandboxExecutionPolicy): SandboxPolicy {
  if (!isConfinedMode(policy.mode)) {
    throw new SandboxError(
      'SANDBOX_MODE_NOT_CONFINABLE',
      `模式 ${policy.mode} 不受限，不得进入沙箱提供方：请在调用方以显式分支直接启动原命令行。`,
    );
  }
  assertResolvedRoot(policy.workspaceRoot, 'INVALID_WORKSPACE_ROOT', '工作区根');
  for (const extra of policy.extraWritableRoots ?? []) {
    assertResolvedRoot(extra, 'INVALID_WRITABLE_ROOT', '额外可写根');
    assertNotFilesystemRoot(extra);
  }
  for (const constrained of policy.workspaceConstrainedWritableRoots ?? []) {
    assertResolvedRoot(constrained, 'INVALID_WRITABLE_ROOT', '工作区受约束可写根');
    if (
      constrained === policy.workspaceRoot ||
      !containsPath(policy.workspaceRoot, constrained) ||
      !(policy.extraWritableRoots ?? []).includes(constrained)
    ) {
      throw new SandboxError(
        'INVALID_WRITABLE_ROOT',
        `工作区受约束可写根必须是额外可写根中严格位于工作区内的一项，收到：${constrained}。`,
      );
    }
  }
  if (policy.workspaceConstrainedRootIdentity !== undefined) {
    assertResolvedRoot(
      policy.workspaceConstrainedRootIdentity,
      'INVALID_WORKSPACE_ROOT',
      '工作区受约束根身份',
    );
  }
  /*
   * 禁区同等待遇，但**不查"是不是文件系统根"**：`deniedWritableRoots: ['/']` 表达的是
   * "什么都别写"，那是一句自洽且安全的声明——与放行整盘正好相反，没有理由拦它。
   */
  for (const denied of policy.deniedWritableRoots ?? []) {
    assertResolvedRoot(denied, 'INVALID_WRITABLE_ROOT', '禁写根');
  }
  return policy as SandboxPolicy;
}

/**
 * 一个路径是不是落在某个根之下（含等于）。**词法判定**，因为两边都已经解析过了
 * （`resolveSandboxPolicy` 保证）——在这里再去碰盘既多余，也违反本模块不碰文件系统的约束。
 */
export function isWithinRoot(target: string, root: string): boolean {
  if (target === root) {
    return true;
  }
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return target.startsWith(prefix);
}

function assertResolvedRoot(root: string, code: SandboxErrorCode, label: string): void {
  if (!path.isAbsolute(root)) {
    throw new SandboxError(
      code,
      `${label}必须是绝对路径，收到：${root}；先经 resolveSandboxPolicy 解析。`,
    );
  }
  if (normalizeLexically(root) !== root) {
    throw new SandboxError(
      code,
      `${label}必须是已解析、已规范化的路径，收到：${root}；` +
        '含 `..` 或冗余分隔符的根意味着跳过了「先 realpath 再词法规范化」，那是软链越狱的形态。',
    );
  }
}

/**
 * 额外可写根不得是文件系统根。
 *
 * 放行 `/` 的执行**事实上不受限**，可包装结果仍会如实报告后端的 `enforcement`
 * （Seatbelt 上就是 `full`）——那正是 D7 要禁的「静默的不受限透传」，只不过换了个
 * 更难看出来的形态。`workspaceRoot` 不做这个检查：取整盘为工作区至少是一句自洽的
 * 声明，而额外根按定义是在既有边界上**逐条开的口子**，开成整盘就不是口子了。
 */
function assertNotFilesystemRoot(root: string): void {
  if (path.parse(root).root === root) {
    throw new SandboxError(
      'INVALID_WRITABLE_ROOT',
      `额外可写根不得是文件系统根（${root}）：那会让一次仍被报告为受限的执行事实上不受限。`,
    );
  }
}

/**
 * 一个策略实际放行的可写根，**按后端无关的语义算一次**（design D2）。
 *
 * 三个后端此前各写一份同样的 `if (read-only) return []`，那是三份会各自漂移的边界
 * 判定。可写集合的构成只有一句话：
 *
 * > `workspace-write` 给工作区与后端约定的临时区，`read-only` 一个都不给；
 * > 两种模式都再加上策略**显式列名**的额外可写根。
 *
 * 临时区是 D2 明确承认的例外：shell、编译器、打包工具都在那里落中间文件，禁掉等于
 * 什么都跑不了。去重是为了不在授权表里把同一个边界写两遍——重复本身无害，但它会让
 * 「读 argv 就能看清边界」这件事变难。
 *
 * ## 命令那条路与文件工具那条路**共用它**
 *
 * 此前它只喂给沙箱（`Bash`），而 `Write` / `Edit` 另有一套与模式无关的工作区边界。
 * 两套判定必然漂移，且漂移的形态是可以直接说出口的：**`Write` 写不进临时区而 `bash`
 * 能**、**完全访问档下 `bash` 出得去而 `Write` 出不去**。上游把这件事写在它那个同名
 * 函数的文件头上——一个函数，正是为了让这类不对称在结构上长不出来。
 *
 * 入参因此只要「临时区有哪些」这一个宿主事实，不要整个 {@link SandboxHost}：
 * 工具面拿不到、也不该拿到 `isExecutable` 这种探测能力。
 */
export function writableRootsFor(
  policy: SandboxPolicy,
  host: Pick<SandboxHost, 'tempDirs'>,
): readonly string[] {
  const byMode = policy.mode === 'read-only' ? [] : [policy.workspaceRoot, ...host.tempDirs];
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const root of [...byMode, ...(policy.extraWritableRoots ?? [])]) {
    if (!seen.has(root)) {
      seen.add(root);
      roots.push(root);
    }
  }
  return roots;
}

/**
 * **无人值守运行的可写集合收窄**。
 *
 * ## 它挡的是一条完整的攻击链，不是一个假想
 *
 * `workspace-write` 在本仓**不等于"工作区"**：`node/writable-roots.ts` 的
 * `defaultWritableRootsFor` 在非 Windows 上返回 `[homedir]`，`host/run-driver.ts`
 * 把它当 `extraWritableRoots` 原样传进策略，于是 `writableRootsFor` 算出来的
 * 可写集合含**整个 `$HOME`**，且写它不触发审批。链路是：
 *
 * > 无人值守的运行读到一段提示注入 → `rm -rf ~/Documents` → `delete.bulk` → 无人可问
 * > → 预批准放行 → **`~/Documents` 在可写集合里** → 执行。
 *
 * 放开主目录本身是一条有理有据的裁决（不放开就 `npm install` 都跑不了），但那是
 * **交互档**的裁决：那条路上有人坐在屏幕前。无人值守时没有，因此这一档把
 * "workspace-write" 收回这个词的字面意思。
 *
 * ## 为什么逐字段重建而不是删掉一个键
 *
 * 逐字段列出来，**将来给 `SandboxExecutionPolicy` 加的任何新字段都默认进不了无人值守
 * 运行**，除非有人来这里显式把它加上。反过来写（`delete policy.extraWritableRoots`）
 * 的话，下一个放宽用的字段会搭着车自动生效，而那一刻不会有任何地方报错。
 *
 * 收掉的只有额外可写根这一项：禁区（`deniedWritableRoots`）是收紧的一侧，
 * 会话归因是遥测事实，两者都没有理由在这一档消失。
 *
 * ## 「工作区之内」的那些不收，判据是包含关系不是名字
 *
 * 收窄要守的是上面那条链，而那条链**整条都在工作区之外**（`~/Documents` 与工作区是
 * `$HOME` 下的两个兄弟）。一个落在 `workspaceRoot` 里的额外根对它没有任何贡献，
 * 收掉它换不来安全。
 *
 * 而收掉它有代价，且是必然发生的那一种：插件 owner 可以声明工作区里的专用写入落点，
 * **只读**的派生运行（团队成员 / 子代理）能写入自己的结果全靠把它们显式列名——`read-only`
 * 那一档的 `byMode` 是空表，除此之外它一个可写根都没有。全收的结果是一次
 * `approvedMode: 'read-only'` 的无人值守运行派出去的成员**可写根总数为 0，而它手里握着两件
 * owner 工具**——调用了必然失败，且模型换任何写法都改不了。
 *
 * 这一条在 `workspace-write` 档下是恒等的（工作区本来就在可写集合里），真正起作用的
 * 只有 `read-only` 那一档。
 */
export function narrowPolicyForUnattended(policy: SandboxExecutionPolicy): SandboxExecutionPolicy {
  /*
   * 两端都已经过 `resolveSandboxPolicy` 的 `resolveRoot`（realpath + 词法规范化），
   * 因此这里比的是解析后的形态——软链指到工作区外的"看着像在里面"的根，在那一步
   * 就已经变成了它真正指向的地方，`containsPath` 于是判得对。
   *
   * **必须是严格在里面，工作区根自己不算。** `containsPath(x, x)` 为真，而一个等于
   * 工作区根的额外根表达的是"整个工作区可写"——那恰恰是 `read-only` 这一档说它不给的
   * 东西。owner 声明的工作区内落点严格在里面，不受这一条影响。
   *
   * ## 这条路怎么走得到，如实写清楚（默认装机走不到）
   *
   * 撞上它需要 `extraWritableRoots` 里出现一个**等于工作区根**的值，而今天唯一那么宽的
   * 产出方是 `defaultWritableRootsFor` 给的 `[$HOME]`——也就是要 `workspaceRoot === $HOME`。
   *
   * **默认布局下这一步会被另一道闸挡住**：`createWorkspaceScope` 的
   * `assertKeepsLogsOutside` 拒绝任何圈住数据根的工作区根，而数据根默认是 `~/.topos`，
   * 于是 `root = $HOME` 当场抛 `WorkspaceBoundaryError`。那道闸是为别的目的写的，
   * 这里只是**顺带**挡住了。
   *
   * 把数据根挪出主目录（`TOPOS_HOME` / `--home` / 引导文件里的落点，都是产品自己提供的
   * 正常配置路径）之后，`root = $HOME` 就建得出来了——那时一条界面上写着"只读"的无人
   * 值守任务会拿到整个 `$HOME` 的写权限，design §3.1 那条攻击链第四环原样复活。
   *
   * 也就是说：**缺陷是真的，但它今天靠一道为别的事写的闸间接挡着**。指望那道闸继续挡是
   * 错的——它随时可能因为别的理由放宽，而放宽的人没有理由知道这里在借它的力。
   */
  const inside = (policy.extraWritableRoots ?? []).filter(
    // 两半都走 `containsPath`：右半判"在不在里面"，左半判"是不是根自己"。相等这一半
    // 若写成裸 `!==`，就是在这个模块里另起一套路径比较，而本函数是公开导出的
    // ——调用方给的形态不归它管，规范化只能由同一个判定负责。
    (root) => !containsPath(root, policy.workspaceRoot) && containsPath(policy.workspaceRoot, root),
  );
  const constrained = (policy.workspaceConstrainedWritableRoots ?? []).filter((root) =>
    inside.includes(root),
  );
  return {
    mode: policy.mode,
    workspaceRoot: policy.workspaceRoot,
    ...(inside.length === 0 ? {} : { extraWritableRoots: inside }),
    ...(constrained.length === 0 ? {} : { workspaceConstrainedWritableRoots: constrained }),
    ...(constrained.length === 0 || policy.workspaceConstrainedRootIdentity === undefined
      ? {}
      : { workspaceConstrainedRootIdentity: policy.workspaceConstrainedRootIdentity }),
    ...(policy.deniedWritableRoots === undefined
      ? {}
      : { deniedWritableRoots: policy.deniedWritableRoots }),
    ...(policy.sessionId === undefined ? {} : { sessionId: policy.sessionId }),
  };
}

/**
 * 这份策略要在可写根里挖掉哪些洞，**只留真正落在可写集合之内的那些**。
 *
 * 筛掉够不着的那些不是优化：一条 `(deny file-write* (subpath "/etc"))` 在本来就写不了
 * `/etc` 的策略里是**噪音**，而策略正文是排障时用肉眼读的东西（`-p` 内联在 argv 上）。
 * 留一堆恒真的规则，等于让"读 argv 就能看清边界"这件事变难。
 */
export function deniedWritableRootsFor(
  policy: SandboxPolicy,
  host: Pick<SandboxHost, 'tempDirs'>,
): readonly string[] {
  const writable = writableRootsFor(policy, host);
  return (policy.deniedWritableRoots ?? []).filter((denied) =>
    writable.some((root) => isWithinRoot(denied, root)),
  );
}

function assertArgv(argv: readonly string[]): void {
  if (argv.length === 0 || argv[0] === undefined || argv[0] === '') {
    throw new SandboxError(
      'INVALID_ARGV',
      '命令行数组必须至少含一个非空的程序名；本接缝收的是确切的 argv，不是 shell 字符串。',
    );
  }
}

export interface CreateSandboxOptions {
  /** 候选后端，按优先级排列。空数组即「本平台没有候选」，confine 一律拒绝。 */
  readonly backends: readonly SandboxBackend[];
  /**
   * 遥测出口。**每条装配路径都得有**：所选后端与执行完整性是事实，
   * 不该因为宿主选了哪种装配方式而在日志里消失（见 `telemetry.ts`）。
   */
  readonly telemetry?: SandboxTelemetrySink | undefined;
}

/**
 * 把候选后端串成一个接缝。
 *
 * **不持有任何跨调用的可变状态**：策略随调用携带（D4），后端选择是纯查询。
 * 一旦这里出现缓存，两个并发消费者就会互相污染彼此的边界——那是最难查的一类安全事故。
 */
export function createSandbox(options: CreateSandboxOptions): SandboxSeam {
  const backends = [...options.backends];
  const ids = backends.map((backend) => backend.id);

  return Object.freeze({
    confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv {
      const confined = assertConfinedPolicy(policy);
      assertArgv(argv);
      const rejected: string[] = [];
      for (const backend of backends) {
        if (backend.supports()) {
          const wrapped = backend.confine(argv, confined);
          // 这条链没有功能探针参与过，如实记为 unprobed——记成 passed 等于声称
          // 做过一次并不存在的验证。
          reportSandboxSelection(options.telemetry, {
            policy: confined,
            confined: wrapped,
            disposition: 'unprobed',
            candidates: ids,
            rejected,
          });
          return wrapped;
        }
        rejected.push(`${backend.id}:unsupported`);
      }
      reportSandboxSelection(options.telemetry, {
        policy: confined,
        disposition: 'failed',
        candidates: ids,
        rejected,
      });
      throw new SandboxUnavailableError(ids);
    },
  });
}
