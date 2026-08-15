/**
 * 功能探针的**确定性替身**（design D8 / Migration Plan 第 1 条）。
 *
 * 探针的定义就是「真的跑一条最小命令」，可它要验的那些主机形态——非特权用户
 * 命名空间被禁、启动器建不出受限令牌、后端根本没拦住写入——在开发机上一个都
 * 复现不了。所以观察结果做成可编程的替身，真主机的用例（`node-probe.test.ts`）
 * 只负责证明「真跑一遍」这条路本身是通的。
 */
import type { SandboxProbeObservation, SandboxProbePort, SandboxProbeSpec } from '@/exec/probe';

export const PROBE_SPEC: SandboxProbeSpec = Object.freeze({
  workspaceRoot: '/probe-root',
  target: '/probe-root/topos-probe.tmp',
  argv: Object.freeze(['/bin/sh', '-c', ": > '/probe-root/topos-probe.tmp'"]),
});

/** 限制确实生效：写没落盘，命令非零退出，stderr 是本后端的方言。 */
export function enforced(backendId: string): SandboxProbeObservation {
  return { exitCode: 1, stderr: `sh: ${PROBE_SPEC.target}: ${backendId}: denied\n`, wrote: false };
}

/** 限制没生效：包装照做，写却真的落了盘——只看「二进制在不在」的探针会漏掉它。 */
export function notEnforced(): SandboxProbeObservation {
  return { exitCode: 0, stderr: '', wrote: true };
}

/** 运行器起不来（如非特权用户命名空间被禁）：命令根本没执行。 */
export function runnerFailure(backendId: string): SandboxProbeObservation {
  return {
    exitCode: 125,
    stderr: `${backendId}: fatal: setting up uid map failed\n`,
    wrote: false,
  };
}

/** 命令自称成功却没留下文件：既证明不了限制生效，也证明不了没生效。 */
export function inconclusive(): SandboxProbeObservation {
  return { exitCode: 0, stderr: '', wrote: false };
}

/** 连进程都没起来。 */
export function launchFailed(): SandboxProbeObservation {
  return { exitCode: null, stderr: '', wrote: false, spawnError: 'spawn ENOENT' };
}

export interface FakeProbeOptions {
  /** 后端 id → 这台主机上的观察结果。缺省视为「限制生效」。 */
  readonly outcomes?: Readonly<Record<string, SandboxProbeObservation>>;
  /** 记录探测过哪些后端（按顺序），用来验证「唯一候选跳过探测」与缓存。 */
  readonly runs?: string[];
}

/**
 * 替身端口：从包装后的 argv 头部认出是哪个后端在被探测。
 *
 * `stubBackend` 把 argv 包成 `['stub:<id>', ...]`，因此不必给端口额外的上下文——
 * 端口拿到的就是真实场景里拿到的东西：一条已经包装好的命令行。
 */
export function fakeProbePort(options: FakeProbeOptions = {}): SandboxProbePort {
  return {
    spec: () => PROBE_SPEC,
    run: (_spec: SandboxProbeSpec, argv: readonly string[]): SandboxProbeObservation => {
      const backendId = (argv[0] ?? '').replace(/^stub:/, '');
      options.runs?.push(backendId);
      return options.outcomes?.[backendId] ?? enforced(backendId);
    },
  };
}
