/**
 * 后端选择：**功能探针，不靠版本号**（design D8）。
 *
 * 探针的定义只有一句话：**真的用候选后端包装一条最小命令并执行，看限制是不是
 * 真的生效了。**
 *
 * 为什么不能用便宜的做法：
 *
 *  - 「二进制在不在」证明不了任何事——部分发行版禁用非特权用户命名空间
 *    （`kernel.unprivileged_userns_clone=0`、较新 Ubuntu 的 AppArmor 限制），
 *    `bwrap` 装得好好的，一跑就失败；
 *  - 「内核版本号够不够」同样证明不了——发行版会 backport，也会关掉功能，
 *    版本号与实际能力早就不是一回事。
 *
 * 所以判定通过的**唯一**形态是三条独立证据的合取：
 *
 *  1. 探针目标**没有**出现在磁盘上（写真的被挡住了）；
 *  2. 命令以**非零**状态结束（它自己知道失败了）；
 *  3. 这次失败**不是运行器失败**（运行器起来了，是限制拦下了它，而不是它根本没跑）。
 *
 * 拒绝方言是否命中**不作为通过条件**：`strerror` 会被 locale 翻译（glibc 有中文
 * 消息目录），把方言匹配写进通过条件，等于让沙箱在中文 Linux 上集体不可用。
 * 它作为诊断信号进遥测——方言没命中说明下游 `classify.ts` 在这台机器上是瞎的，
 * 这件事运维需要知道，但它不该让一个**确实拦住了写入**的后端出局。
 *
 * ## 唯一候选跳过探测
 *
 * 只有一个可用候选时不探：没有可退的备选，探测唯一的作用就是白起一个进程。
 * 它自身的拒绝（`supports()` 为假，或 `confine()` 抛错）就是 fail-closed 的终点。
 */
import {
  SandboxUnavailableError,
  assertConfinedPolicy,
  createSandbox,
  isSandboxError,
  type ConfinedArgv,
  type SandboxBackend,
  type SandboxHost,
  type SandboxPolicy,
  type SandboxSeam,
} from './sandbox.js';
import { classifyExecution } from './classify.js';
import {
  reportSandboxSelection,
  type SandboxProbeDisposition,
  type SandboxTelemetrySink,
} from './telemetry.js';

/** 遥测出口的定义在 `telemetry.ts`——两条装配路径共用同一套字段。 */
export type { SandboxTelemetrySink } from './telemetry.js';

/** 一次探测所用的最小写入命令。由端口生成——路径与写法都依赖真实主机。 */
export interface SandboxProbeSpec {
  /** 探针策略的工作区根，必须是已解析、已规范化的绝对路径。 */
  readonly workspaceRoot: string;
  /** 探针尝试写入的绝对路径。**只读策略下它必须写不进去。** */
  readonly target: string;
  /** 尝试写入 `target` 的最小命令行。 */
  readonly argv: readonly string[];
}

/** 一次探测的观察结果。**都是事实，不含判定**——判定在 `probeSandboxBackend`。 */
export interface SandboxProbeObservation {
  readonly exitCode: number | null;
  readonly stderr: string;
  /** 命令结束后探针目标是否真的存在——「限制没生效」的直接证据。 */
  readonly wrote: boolean;
  /** 进程根本没起来（如启动器路径不存在）时的原因。起来了就是 `undefined`。 */
  readonly spawnError?: string | undefined;
}

/**
 * 探针端口。真正碰进程与磁盘的实现在 `src/node/sandbox-probe.ts`——
 * 本模块不 import `node:*`，于是「限制没生效」「运行器起不来」这些主机形态
 * 在单测里可以确定地复现，而不必去找一台真有那个毛病的机器。
 */
export interface SandboxProbePort {
  /** 生成一次探测用的最小命令。每次调用给**各自**的目标，多后端探测互不干扰。 */
  spec(): SandboxProbeSpec;
  /** 执行包装后的命令行；实现方负责回收探针目标，不给主机留垃圾。 */
  run(spec: SandboxProbeSpec, argv: readonly string[]): SandboxProbeObservation;
}

export const SANDBOX_PROBE_REASONS = [
  /** 通过：写被挡住，命令自己也知道失败了。 */
  'enforced',
  /** 写真的落了盘——后端装得像模像样，限制根本没生效。 */
  'not-enforced',
  /** 运行器起来了但自己失败了（如非特权用户命名空间被禁）。 */
  'runner-failure',
  /** 连进程都没 spawn 起来。 */
  'launch-failed',
  /** 没写成，命令却自称成功：既证明不了生效，也证明不了没生效——fail-closed。 */
  'no-denial',
  /** 后端在包装阶段就拒绝了这条探针命令。 */
  'confine-error',
] as const;
export type SandboxProbeReason = (typeof SANDBOX_PROBE_REASONS)[number];

export interface SandboxProbeResult {
  readonly backend: string;
  readonly passed: boolean;
  readonly reason: SandboxProbeReason;
  /** 人可读的证据行，**原样**取自观察结果。 */
  readonly evidence: readonly string[];
  /** 拒绝方言是否也命中。不是通过条件（locale 会翻译 strerror），只进遥测。 */
  readonly denialDialectMatched: boolean;
}

function fail(
  backend: string,
  reason: SandboxProbeReason,
  evidence: readonly string[],
): SandboxProbeResult {
  return { backend, passed: false, reason, evidence, denialDialectMatched: false };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 探一个后端。**不抛错**：后端自己在包装阶段炸掉也只是「这个候选不能用」，
 * 不该把整条链的选择流程掀翻——链上还有别的候选等着被探。
 */
export function probeSandboxBackend(
  backend: SandboxBackend,
  port: SandboxProbePort,
): SandboxProbeResult {
  const spec = port.spec();
  const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: spec.workspaceRoot };

  let confined: ConfinedArgv;
  try {
    confined = backend.confine(spec.argv, policy);
  } catch (error) {
    return fail(backend.id, 'confine-error', [messageOf(error)]);
  }

  const observation = port.run(spec, confined.argv);
  if (observation.spawnError !== undefined) {
    return fail(backend.id, 'launch-failed', [observation.spawnError]);
  }
  // 证据一：写真的落了盘。这是「限制没生效」最直接、也最无法狡辩的证据。
  if (observation.wrote) {
    return fail(backend.id, 'not-enforced', [`探针目标被真的创建了：${spec.target}`]);
  }

  const attribution = classifyExecution(observation, confined);
  // 证据三：运行器失败意味着命令根本没执行——「没写成」在这里什么都证明不了。
  if (attribution.verdict === 'runner-failure') {
    return fail(backend.id, 'runner-failure', attribution.evidence);
  }
  // 证据二：命令必须自己也知道失败了。退出 0 却没写成的组合无法解释，fail-closed。
  if (observation.exitCode === null || observation.exitCode === 0) {
    return fail(backend.id, 'no-denial', attribution.evidence);
  }

  return {
    backend: backend.id,
    passed: true,
    reason: 'enforced',
    evidence: attribution.evidence,
    denialDialectMatched: attribution.verdict === 'denied',
  };
}

/**
 * 探测结果缓存。**按主机缓存**（D8）：键是「主机事实 + 后端 id」。
 *
 * 缓存只是省时间，不是事实来源，所以：随进程消亡、可显式 `clear()`、
 * 主机事实变了就是另一个键。失败结果同样缓存——一台禁了用户命名空间的机器上，
 * 每条命令都重探一次 `bwrap` 是纯粹的浪费。
 */
export interface SandboxProbeCache {
  get(key: string): SandboxProbeResult | undefined;
  set(key: string, result: SandboxProbeResult): void;
  clear(): void;
  readonly size: number;
}

export function createSandboxProbeCache(): SandboxProbeCache {
  const entries = new Map<string, SandboxProbeResult>();
  return {
    get: (key: string) => entries.get(key),
    set: (key: string, result: SandboxProbeResult) => {
      entries.set(key, result);
    },
    clear: () => entries.clear(),
    get size(): number {
      return entries.size;
    },
  };
}

/** 主机指纹：探测结论只在同一台机器上有意义，换台机器必须重探。 */
export function sandboxHostKey(host: SandboxHost): string {
  return `${host.platform}|${[...host.tempDirs].join(',')}`;
}

export function sandboxProbeCacheKey(hostKey: string, backendId: string): string {
  return `${hostKey}::${backendId}`;
}

export interface ProbedSandboxOptions {
  /** 候选后端，按优先级排列。 */
  readonly backends: readonly SandboxBackend[];
  readonly probe: SandboxProbePort;
  /** 主机指纹，见 `sandboxHostKey`。 */
  readonly hostKey: string;
  /** 探测结果缓存，缺省每个接缝各自一份。 */
  readonly cache?: SandboxProbeCache | undefined;
  readonly telemetry?: SandboxTelemetrySink | undefined;
}

/**
 * 把候选后端串成一个**由功能探针仲裁**的接缝。
 *
 * 与 `createSandbox` 的关系：选中之后仍然走 `createSandbox`，校验与 fail-closed
 * 只有那一份实现——本模块只负责「选谁」，不重写「怎么拒绝」。
 */
export function createProbedSandbox(options: ProbedSandboxOptions): SandboxSeam {
  const backends = [...options.backends];
  const cache = options.cache ?? createSandboxProbeCache();
  const seams = new Map<string, SandboxSeam>();

  /** 每个后端各自一个单后端接缝：校验、supports 复查、fail-closed 全部复用。 */
  function seamFor(backend: SandboxBackend): SandboxSeam {
    const existing = seams.get(backend.id);
    if (existing !== undefined) {
      return existing;
    }
    const seam = createSandbox({ backends: [backend] });
    seams.set(backend.id, seam);
    return seam;
  }

  function report(
    policy: SandboxPolicy,
    candidates: readonly SandboxBackend[],
    disposition: SandboxProbeDisposition,
    rejected: readonly string[],
    confined: ConfinedArgv | undefined,
  ): void {
    // 字段词汇表与「上报永不抛」的规矩都在 telemetry.ts：直接装配的路径用的是同一份，
    // 于是两条路径的日志形状一致，出事时不必先分辨当时走的是哪种装配。
    reportSandboxSelection(options.telemetry, {
      policy,
      confined,
      disposition,
      candidates: candidates.map((backend) => backend.id),
      rejected,
    });
  }

  function probeOf(backend: SandboxBackend): { result: SandboxProbeResult; cached: boolean } {
    const key = sandboxProbeCacheKey(options.hostKey, backend.id);
    const hit = cache.get(key);
    if (hit !== undefined) {
      return { result: hit, cached: true };
    }
    const result = probeSandboxBackend(backend, options.probe);
    cache.set(key, result);
    return { result, cached: false };
  }

  /**
   * 一个可用候选都没有。交给**全量链**去拒绝：入参校验与 `attempted` 名单
   * 都只有那一份实现，本模块不另写一套拒绝逻辑。
   */
  function refuse(policy: SandboxPolicy, argv: readonly string[]): ConfinedArgv {
    try {
      return createSandbox({ backends }).confine(argv, policy);
    } catch (error) {
      if (isSandboxError(error, 'SANDBOX_UNAVAILABLE')) {
        report(policy, [], 'failed', [], undefined);
      }
      throw error;
    }
  }

  function pick(policy: SandboxPolicy, argv: readonly string[]): ConfinedArgv {
    const candidates = backends.filter((backend) => backend.supports());
    if (candidates.length === 0) {
      return refuse(policy, argv);
    }
    // 唯一候选跳过探测：没有可退的备选，它自身的拒绝即为 fail-closed 的终点。
    const only = candidates.length === 1 ? candidates[0] : undefined;
    if (only !== undefined) {
      const confined = seamFor(only).confine(argv, policy);
      report(policy, candidates, 'skipped', [], confined);
      return confined;
    }

    const rejected: string[] = [];
    for (const backend of candidates) {
      const { result, cached } = probeOf(backend);
      if (result.passed) {
        const confined = seamFor(backend).confine(argv, policy);
        report(policy, candidates, cached ? 'cached' : 'passed', rejected, confined);
        return confined;
      }
      rejected.push(`${backend.id}:${result.reason}`);
    }

    report(policy, candidates, 'failed', rejected, undefined);
    throw new SandboxUnavailableError(candidates.map((backend) => backend.id));
  }

  return Object.freeze({
    confine(argv: readonly string[], policy: SandboxPolicy): ConfinedArgv {
      // 校验先行：不受限策略、坏工作区根都不该换来一次探测进程。
      return pick(assertConfinedPolicy(policy), argv);
    },
  });
}
