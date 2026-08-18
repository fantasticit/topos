/**
 * `topos doctor`（tasks 5.5，design D2）。
 *
 * design 把它列为**必需**，理由很具体：沙箱的可用后端与**强制完整性**随主机而变，
 * 用户必须能一眼看到自己这台机器上实际拿到的是哪一档。一个报告"沙箱已启用"
 * 却不说是 `full` 还是 `partial` 的自检，比没有自检更糟——它让人以为自己受保护。
 *
 * 三项都**真的去问**，不靠推断：
 *
 *  - 端点：真发一次请求（可注入替身）。"配置里写了地址"证明不了它通。
 *  - 沙箱：真调一次 `confine`，拿回**后端 id 与执行完整性**。
 *    不查二进制在不在、不看内核版本号——那两样都证明不了限制会生效。
 *  - 技能：真去列一遍工作区的技能目录。
 */
import type { SandboxEnforcement } from '@topos/core';

import { EXIT_CODES } from '../exit-codes.js';
import { CLI_VERSION, runtimeFacts } from '../version.js';

import { readConfig, type EnvTable } from './config.js';
import { openProcess, openWorkspace } from './runtime.js';
import {
  loadSettings,
  resolveHome,
  type ResolvedSettings,
  type SettingSources,
} from './settings.js';
import type { CliIo } from '../cli.js';

/** 端点连通性探针。缺省真发一次请求；测试注入替身。 */
export type EndpointProbe = (baseUrl: string) => Promise<{ ok: boolean; detail: string }>;

export interface DoctorDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  readonly probeEndpoint?: EndpointProbe;
  readonly timeoutMs?: number;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**。 */
  readonly homedir?: string;
}

export interface EndpointFacts {
  readonly configured: boolean;
  readonly missing: readonly string[];
  readonly reachable: boolean | undefined;
  readonly detail: string;
  /**
   * 每一项**最终由谁定的**。
   *
   * 配置有了两个来源之后，"我明明改了配置文件却没生效"变成一个自检答得上、
   * 而用户自己答不上的问题——环境变量里一个忘了 unset 的 `TOPOS_MODEL` 长得
   * 和没配一模一样。
   */
  readonly sources: SettingSources;
}

export interface SandboxFacts {
  readonly available: boolean;
  readonly backend: string | undefined;
  /** **本机实际拿到的那一档**。这是本命令存在的首要理由。 */
  readonly enforcement: SandboxEnforcement | undefined;
  /** 部署要求的完整性。低于要求时用户得知道。 */
  readonly required: SandboxEnforcement;
  readonly detail: string;
}

export interface SkillFacts {
  readonly discovered: boolean;
  readonly names: readonly string[];
  readonly detail: string;
}

export interface DoctorFacts {
  readonly endpoint: EndpointFacts;
  readonly sandbox: SandboxFacts;
  readonly skills: SkillFacts;
}

const DEFAULT_TIMEOUT_MS = 5_000;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 缺省探针：真发一次请求。连不通与"通了但返回 4xx"都算通——我们探的是链路。 */
async function defaultProbe(
  baseUrl: string,
  timeoutMs: number,
): Promise<{ ok: boolean; detail: string }> {
  try {
    const response = await fetch(baseUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: true, detail: `HTTP ${response.status}` };
  } catch (error: unknown) {
    return { ok: false, detail: messageOf(error) };
  }
}

async function endpointFacts(deps: DoctorDeps, config: ResolvedSettings): Promise<EndpointFacts> {
  if (config.endpoint === undefined) {
    return {
      configured: false,
      missing: config.missing,
      reachable: undefined,
      detail: `未配置：${config.missing.join('、')}`,
      sources: config.sources,
    };
  }
  const probe =
    deps.probeEndpoint ??
    ((url: string) => defaultProbe(url, deps.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  // 探针**自己**炸了也只输在这一项上：自检的存在意义就是在环境不全时说清缺了什么，
  // 它自己先崩掉，等于把"哪里坏了"换成了"整个都坏了"。缺省探针内部已经兜住了，
  // 但 `EndpointProbe` 是转出去的类型，宿主换一个实现进来就不再有那道兜底。
  try {
    const result = await probe(config.endpoint.baseUrl);
    return {
      configured: true,
      missing: [],
      reachable: result.ok,
      detail: result.detail,
      sources: config.sources,
    };
  } catch (error: unknown) {
    return {
      configured: true,
      missing: [],
      reachable: false,
      detail: messageOf(error),
      sources: config.sources,
    };
  }
}

/**
 * 沙箱事实：**真包一条最小命令**，看拿回来的是哪个后端、哪一档完整性。
 *
 * 用 `read-only` 策略：它是最紧的一档，能过它就说明限制真的接上了。
 *
 * 转出去是给现场导出用的（design D5 点名要后端名与执行完整性）。**同一份探测，
 * 两个消费者**：自检说 partial 而归档说 full 是最能误导人的那种不一致，
 * 而两处各写一遍探测正是它的来路。
 */
export function collectSandboxFacts(env: EnvTable, homedir?: string): SandboxFacts {
  // 完整性要求只来自环境变量（它是一句关于**这次部署**的话，不进落盘设置），
  // 但数据根仍要认引导文件——否则自检探的是另一棵目录树里的沙箱。
  const config = readConfig(env);
  const runtime = openProcess({ home: resolveHome(env, { homedir }), homedir, env });
  try {
    /*
     * 这条载荷**从不执行**：`confine` 是纯函数，只把 argv 包装出来。自检看的是
     * 「包得出来吗、哪个后端、哪一档完整性」，不是「跑得起来吗」。因此
     * `/bin/true` 在 Windows 上不构成误报——那台机器上真正的答案由
     * `supports()` 给出（没配启动器就抛 `SANDBOX_UNAVAILABLE`），与载荷名无关。
     *
     * 将来加功能探针（`topos-sandbox` D8：真跑一条命令去验限制生效）时，
     * **这里必须换成按平台的载荷**，否则 Windows 上会拿一个不存在的程序去证伪沙箱。
     */
    const confined = runtime.sandbox.confine(['/bin/true'], {
      mode: 'read-only',
      workspaceRoot: runtime.home,
    });
    return {
      available: true,
      backend: confined.backend,
      enforcement: confined.enforcement,
      required: config.requiredEnforcement,
      detail:
        confined.enforcement === 'partial'
          ? '只能管住所承诺效果的一个子集：需要绝对边界的调用方不得把它当作 full'
          : '所承诺的文件效果均由内核强制',
    };
  } catch (error: unknown) {
    return {
      available: false,
      backend: undefined,
      enforcement: undefined,
      required: config.requiredEnforcement,
      // `isSandboxError` 的分支不额外措辞：`SandboxUnavailableError` 的消息里
      // 已经写明了试过哪些后端，重写一遍只会丢信息。
      detail: messageOf(error),
    };
  } finally {
    runtime.dispose();
  }
}

async function skillFacts(deps: DoctorDeps, config: ResolvedSettings): Promise<SkillFacts> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  try {
    // 工作区取的是**解析后的那一个**（环境变量 > `ws use` 选中项 > 内置默认）。
    // 少了这一层，自检报的是另一个工作区的技能——一份看着正常、内容却答非所问的报告。
    const workspace = await openWorkspace(runtime, {
      userId: config.userId,
      workspaceId: config.workspaceId,
      // **不创建**：自检不该有副作用。工作区不存在本身就是一条要报的事实。
      createIfMissing: false,
    });
    try {
      const names = await workspace.skills.list();
      return {
        discovered: true,
        names,
        detail: names.length === 0 ? '工作区里没有技能目录' : `${names.length} 个`,
      };
    } finally {
      workspace.dispose();
    }
  } catch (error: unknown) {
    return {
      discovered: false,
      names: [],
      detail: messageOf(error),
    };
  } finally {
    runtime.dispose();
  }
}

export async function collectDoctorFacts(deps: DoctorDeps): Promise<DoctorFacts> {
  // 一份设置，三项事实共用。各读各的话，端点那一项报的可能来自配置文件，
  // 而技能那一项去的是另一个工作区——两句都对，合起来解释不通。
  const config = await loadSettings(deps.env, { homedir: deps.homedir });
  return {
    endpoint: await endpointFacts(deps, config),
    sandbox: collectSandboxFacts(deps.env, deps.homedir),
    skills: await skillFacts(deps, config),
  };
}

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  env: '环境变量',
  file: '配置文件',
  default: '内置默认',
};

/**
 * 出处那一行。**逐项列，不合并成一句**：三项来自不同层是常态
 * （文件里配好端点、临时用环境变量换个模型），合并成"部分来自…"就没法排障了。
 */
function sourceLine(sources: SettingSources): string {
  const parts = [
    `地址 ${SOURCE_LABELS[sources.baseUrl] ?? sources.baseUrl}`,
    `密钥 ${SOURCE_LABELS[sources.apiKey] ?? sources.apiKey}`,
    `模型 ${SOURCE_LABELS[sources.model] ?? sources.model}`,
  ];
  return `  出处：${parts.join('，')}`;
}

function endpointLine(facts: EndpointFacts): string {
  if (!facts.configured) {
    return `端点：未配置（${facts.missing.join('、')}）`;
  }
  return facts.reachable === true
    ? `端点：可达（${facts.detail}）`
    : `端点：不可达（${facts.detail}）`;
}

/** 完整性那一行**必须写出实际拿到的档位**，且低于要求时明说。 */
function sandboxLines(facts: SandboxFacts): readonly string[] {
  if (!facts.available) {
    return [`沙箱：无可用后端`, `  ${facts.detail}`];
  }
  const degraded = facts.enforcement === 'partial' && facts.required === 'full';
  return [
    `沙箱：${facts.backend ?? '（未知后端）'}，强制完整性 ${facts.enforcement ?? '（未知）'}` +
      `（部署要求 ${facts.required}）${degraded ? ' —— 低于要求' : ''}`,
    `  ${facts.detail}`,
  ];
}

export function formatDoctor(facts: DoctorFacts): string {
  const runtime = runtimeFacts();
  return [
    `topos ${CLI_VERSION} · Node ${runtime.nodeVersion} · ${runtime.platform}/${runtime.arch}`,
    endpointLine(facts.endpoint),
    sourceLine(facts.endpoint.sources),
    ...sandboxLines(facts.sandbox),
    facts.skills.discovered
      ? `技能：${facts.skills.detail}${facts.skills.names.length === 0 ? '' : `（${facts.skills.names.join('、')}）`}`
      : `技能：发现失败 —— ${facts.skills.detail}`,
  ].join('\n');
}

/**
 * 退出码。
 *
 * 自检报出问题时**不返回 0**：脚本要能据它拦住一次注定跑不动的部署。
 * 优先级按"改起来最要紧"排：沙箱 > 配置 > 连通性。
 */
export function doctorExitCode(facts: DoctorFacts): number {
  if (!facts.sandbox.available) {
    return EXIT_CODES.SANDBOX_UNAVAILABLE;
  }
  if (!facts.endpoint.configured) {
    return EXIT_CODES.USAGE;
  }
  return facts.endpoint.reachable === true ? EXIT_CODES.OK : EXIT_CODES.ERROR;
}

export async function doctorCommand(deps: DoctorDeps): Promise<number> {
  const facts = await collectDoctorFacts(deps);
  deps.io.out(formatDoctor(facts));
  return doctorExitCode(facts);
}
