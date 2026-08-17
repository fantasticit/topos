/**
 * 沙箱后端的选择（seam 三角色里的 **Service Provider** 侧）。
 *
 * 与 `storage.ts` 同规矩：**只有组合根按配置选定并造出实例**，其余模块一律接收
 * 已装配好的接缝。选择器本身不出包——能拿到它就能在组合根之外造接缝。
 *
 * ## 组链与仲裁
 *
 * 后端链按平台组装，多候选时由**功能探针**仲裁（design D8）：探针真的跑一条最小
 * 命令，验证限制是否生效，而不是查二进制在不在、内核版本号够不够。唯一候选跳过
 * 探测——没有可退的备选，它自身的拒绝就是 fail-closed 的终点。
 *
 * ## 后端模块可以缺席
 *
 * 平台候选表只登记**本包已经落地**的后端，其余经 `backends` 选项注入——
 * 静态 `import` 一个不存在的文件会让整个包连编译都过不去，那不是「容忍缺失」。
 * 注入口同时也是远程执行 / 容器化后端的接入点，登记不登记都不必改本文件的逻辑。
 *
 * 另一层缺席在后端内部：`supports()` 为假的后端**仍留在链上**，于是它会出现在
 * `SandboxUnavailableError.attempted` 里——运维看得见「试过它，是原生依赖没装」，
 * 而不是面对一句「本平台无候选」。
 *
 * ## 装配成功 ≠ 本主机能限制
 *
 * 没有可用后端时 `confine` 抛 `SANDBOX_UNAVAILABLE`，**fail-closed 发生在调用点
 * 而不是装配点**（design D7）：一个全程以 `danger-full-access` 运行的宿主
 * 不该连进程都起不来。
 */
import { createBwrapBackend } from '../exec/backends/bwrap.js';
import { createLandlockBackend } from '../exec/backends/landlock.js';
import { createSeatbeltBackend } from '../exec/backends/seatbelt.js';
import { createWindowsAclBackend } from '../exec/backends/windows-acl.js';
import {
  createProbedSandbox,
  sandboxHostKey,
  type SandboxProbeCache,
  type SandboxProbePort,
  type SandboxTelemetrySink,
} from '../exec/probe.js';
import type { SandboxBackend, SandboxHost, SandboxSeam } from '../exec/index.js';
import {
  createNodeSandboxHost,
  createNodeSandboxProbe,
  resolveWindowsConfineArgv,
} from '../node/index.js';

import { CompositionError } from './errors.js';

/** 配置形态：按平台自动组链，或直接给一个实现（远程执行、容器化后端接进来时用）。 */
export type SandboxSelector = 'auto' | SandboxSeam;

export interface SelectSandboxOptions {
  readonly selector?: SandboxSelector | undefined;
  readonly host?: SandboxHost | undefined;
  /**
   * 额外候选后端，接在平台内置候选之后，顺序即优先级。
   *
   * 这是「后端模块可以缺席」的落点：Linux 的 bwrap / Landlock 落地前，宿主可以
   * 自己注入；落地后改成在 `platformBackends` 里登记。
   */
  readonly backends?: readonly SandboxBackend[] | undefined;
  /** 功能探针端口，缺省真起进程的 Node 实现。 */
  readonly probe?: SandboxProbePort | undefined;
  /** 探测结果缓存，缺省每个接缝各自一份（进程内、按主机键）。 */
  readonly probeCache?: SandboxProbeCache | undefined;
  readonly telemetry?: SandboxTelemetrySink | undefined;
  /**
   * Windows 受限令牌启动器的 argv 前缀（`[<node>, <runner.js>]`），缺省按
   * `resolveWindowsConfineArgv` 解析：先看部署方配的环境变量，再看本包安装树里
   * 有没有那个可选依赖。拿不到即视为原生扩展缺失，该后端不可用
   * （`topos-windows-runnable` D-W6）。
   */
  readonly windowsLauncherArgv?: readonly string[] | undefined;
}

function platformBackends(host: SandboxHost, options: SelectSandboxOptions): SandboxBackend[] {
  if (host.platform === 'darwin') {
    return [createSeatbeltBackend({ host })];
  }
  if (host.platform === 'win32') {
    const launcherArgv = options.windowsLauncherArgv ?? resolveWindowsConfineArgv();
    // 启动器缺席时仍把后端登记进链：`supports()` 为假会让它落进
    // `SandboxUnavailableError.attempted`，运维因此看得见「试过 Windows 后端，
    // 是原生扩展没配」，而不是面对一句「本平台无候选」。
    return [createWindowsAclBackend({ host, launcherArgv })];
  }
  if (host.platform === 'linux') {
    // bwrap 在前：它不需要额外的原生启动器，且能同时管住绑定挂载与写效果；
    // Landlock 作为第二候选顶上「用户命名空间被禁」的那类主机。两者谁真的
    // 能用不由这里判断——**功能探针说了算**（D8），这正是多候选链存在的理由。
    return [createBwrapBackend({ host }), createLandlockBackend({ host })];
  }
  // 其余平台没有内置候选：没注入就是没有候选，接缝如实拒绝而不是悄悄放行。
  return [];
}

function isSeam(value: unknown): value is SandboxSeam {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as SandboxSeam).confine === 'function'
  );
}

function autoSandbox(options: SelectSandboxOptions): SandboxSeam {
  const host = options.host ?? createNodeSandboxHost();
  return createProbedSandbox({
    backends: [...platformBackends(host, options), ...(options.backends ?? [])],
    // 探针端口在装配时就造好，但它**不在装配时执行任何命令**：
    // 第一次真正需要限制时才会起进程（D7 的「失败时机是调用时」同理）。
    probe: options.probe ?? createNodeSandboxProbe(),
    hostKey: sandboxHostKey(host),
    cache: options.probeCache,
    telemetry: options.telemetry,
  });
}

export function selectSandbox(options: SelectSandboxOptions = {}): SandboxSeam {
  const selector = options.selector ?? 'auto';
  if (selector === 'auto') {
    return autoSandbox(options);
  }
  if (isSeam(selector)) {
    return selector;
  }
  throw new CompositionError(
    'UNKNOWN_SANDBOX_PROVIDER',
    `未知的沙箱配置：${JSON.stringify(selector)}；内置只有 'auto'，` +
      '其余请传入实现了 SandboxSeam 的对象。',
  );
}
