/**
 * 自检的**事实与结论**（`topos-observability` design D5）。
 *
 * 这一半零 Node 依赖，webview 里也跑得动：它不探测任何东西，只描述探测拿回来的
 * 事实，以及从事实读出来的结论。
 *
 * 结论落在这里，是因为**判断各写一份的下场是同一台机器上两个客户端给出不同结论，
 * 而那种分叉不会有人发现**——原话在 `@topos/core` 的 `node/command-capability.ts`
 * （「判定在这里，措辞在宿主」），宿主的 `sandbox-remedy.ts` 是同一条切法的先例。
 * 命令行与桌面共用同一个
 * `sandboxBelowRequirement` / `doctorVerdict`，区别只在一个渲染成文本行、一个渲染
 * 成界面。
 */
import type { SandboxEnforcement } from '@topos/core';

/**
 * 一项设置最终由谁定的。**只进展示与自检**，不参与任何判定。
 *
 * 定义在这里而不是在命令行那一侧：桌面端也要报出处，而两份定义必然漂移。
 */
export type SettingSource = 'env' | 'file' | 'default';

/** 各项设置的出处。自检靠它回答"这次用的密钥到底来自哪儿"。 */
export interface SettingSources {
  readonly userId: SettingSource;
  readonly workspaceId: SettingSource;
  readonly baseUrl: SettingSource;
  readonly apiKey: SettingSource;
  readonly model: SettingSource;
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
  /** **本机实际拿到的那一档**。这是整个自检存在的首要理由。 */
  readonly enforcement: SandboxEnforcement | undefined;
  /** 部署要求的完整性。低于要求时用户得知道。 */
  readonly required: SandboxEnforcement;
  readonly detail: string;
}

export interface DiagnosticFacts {
  readonly title: string;
  readonly status: 'ok' | 'warning' | 'failed';
  readonly detail: string;
  readonly metadata?: Readonly<Record<string, string | number | boolean>> | undefined;
}

export interface DoctorFacts {
  readonly endpoint: EndpointFacts;
  readonly sandbox: SandboxFacts;
  readonly diagnostics: readonly DiagnosticFacts[];
}

/** 档位从紧到松。只有两档，但比较写成序，加档时不必回来改判据。 */
const ENFORCEMENT_RANK: Readonly<Record<SandboxEnforcement, number>> = { partial: 0, full: 1 };

/**
 * 本机拿到的档位**低于部署要求**。
 *
 * 沙箱不可用时返回 `false`，这不是漏判：**"压根没有沙箱"与"有但只管得住一部分"
 * 的处置完全不同**——前者要用户去装一个后端，后者是"能用，但需要绝对边界的
 * 调用方不得把它当 full"。把没有档位读成降级，会让一台根本没有沙箱的机器
 * 收到一句语气过软的话。
 */
export function sandboxBelowRequirement(facts: SandboxFacts): boolean {
  if (facts.enforcement === undefined) {
    return false;
  }
  return ENFORCEMENT_RANK[facts.enforcement] < ENFORCEMENT_RANK[facts.required];
}

/**
 * 整体结论。**优先级按"改起来最要紧"排**：沙箱 > 配置 > 连通性。
 *
 * 降级（`sandboxBelowRequirement`）不进这里：它要在报告里明说，但它不改变
 * "这台机器跑得动"这个结论——算成失败的话，每一台只有 partial 后端的机器都会
 * 被拦下来，而那不是这条判据要表达的意思。
 */
export type DoctorVerdict =
  'ok' | 'sandbox-unavailable' | 'endpoint-unconfigured' | 'endpoint-unreachable';

export function doctorVerdict(facts: DoctorFacts): DoctorVerdict {
  if (!facts.sandbox.available) {
    return 'sandbox-unavailable';
  }
  if (!facts.endpoint.configured) {
    return 'endpoint-unconfigured';
  }
  return facts.endpoint.reachable === true ? 'ok' : 'endpoint-unreachable';
}
