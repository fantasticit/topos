/**
 * 三方插件：**清单驱动、进程隔离**（design §14）。
 *
 * 两条决定整个模块形状的原则：
 *
 *  1. **不采用进程内控制反转。** 三方插件跑在主进程里，等于三方代码拥有你的全部权限——
 *     它能读凭证、能改注册表、能让整个运行时随它一起崩。这不是可以靠代码审查缓解的事。
 *  2. **清单是静态声明，因此权限审计能在加载代码之前完成。** 这是运行时注册给不了的：
 *     一个"运行起来才知道它要什么"的插件，审计的时候它已经在跑了。
 *
 * 由此得到一条硬要求：**能力声明与沙箱策略是同一份数据**。声明不碰网络的插件，
 * 它的进程就在关掉网络的限制下运行——两份配置必然漂移，而漂移的方向永远是更松。
 */
import type { ConfinedSandboxMode } from '../exec/index.js';

export type PluginId = string;

/**
 * 插件声明的能力。**闭集**：新增一种要同时改这里、清单解析与策略映射，漏一处编译不过。
 *
 * 刻意做得很粗：能力不是"权限点"而是"信任档位"。细到"能读哪个目录"的粒度，
 * 用户根本审不动，最后只会全批。
 */
export const PLUGIN_CAPABILITIES = [
  /** 读工作区文件。 */
  'workspace-read',
  /** 写工作区文件。 */
  'workspace-write',
  /** 出站网络。 */
  'network',
  /** 起子进程。 */
  'subprocess',
  /** 向用户提问（经协议的请求帧，与界面同构）。 */
  'ask-user',
] as const;
export type PluginCapability = (typeof PLUGIN_CAPABILITIES)[number];

/** 贡献点：这个插件往运行时里加什么。 */
export const PLUGIN_CONTRIBUTIONS = ['tools', 'prompt-sections', 'experts', 'workflows'] as const;
export type PluginContribution = (typeof PLUGIN_CONTRIBUTIONS)[number];

/**
 * 激活事件：什么时候才把它的进程拉起来。
 *
 * **装了很多插件不等于起很多进程**。没有这一条，一个装了二十个插件的工作区
 * 每次开会话都要起二十个进程，而其中十九个这次根本用不上。
 */
export const PLUGIN_ACTIVATIONS = [
  /** 会话一开就要。**慎用**：它等于放弃按需拉起。 */
  'onStartup',
  /** 模型调到它贡献的某个工具时。 */
  'onToolCall',
  /** 加载它贡献的某个专家 / 流程时。 */
  'onExpert',
  'onWorkflow',
] as const;
export type PluginActivation = (typeof PLUGIN_ACTIVATIONS)[number];

/**
 * 插件贡献的一个工具，**在清单里静态声明**。
 *
 * 为什么不是"跑起来再注册"：宿主要在不拉起插件进程的前提下把工具表交给模型，
 * 而权限审计也要发生在加载它的代码之前（本文件开篇第 2 条）。运行时注册给不了这个。
 */
export interface PluginToolDeclaration {
  readonly name: string;
  readonly description: string;
  /** 入参形状，原样交给模型。形状由插件自己定，宿主不解释。 */
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface PluginManifest {
  readonly id: PluginId;
  readonly name: string;
  readonly description: string;
  readonly version: string;
  /** 声明的能力。**空表是合法的**——一个只贡献提示词分节的插件什么都不需要。 */
  readonly capabilities: readonly PluginCapability[];
  readonly contributions: readonly PluginContribution[];
  readonly activation: readonly PluginActivation[];
  /** 进程入口（相对包根）。审计阶段**不读它**，只在拉起时用。 */
  readonly entry: string;
  /** 贡献的工具。声明了 `tools` 贡献时必有，否则必无（两个方向都在解析时判）。 */
  readonly tools?: readonly PluginToolDeclaration[] | undefined;
}

/**
 * 由清单推出的限制策略。**与能力声明同源**，不是第二份配置。
 *
 * `mode` 只有受限的两档：插件清单里声明不出 `danger-full-access`——与专家配置同规矩，
 * 能往磁盘上放一个包的人不该顺带拿到沙箱的总开关。
 */
export interface PluginPolicy {
  readonly mode: ConfinedSandboxMode;
  readonly network: boolean;
  readonly subprocess: boolean;
  readonly askUser: boolean;
}

export const PLUGIN_STATUSES = ['idle', 'running', 'failed', 'stopped'] as const;
export type PluginStatus = (typeof PLUGIN_STATUSES)[number];

/** 一个插件在本次运行里的状态。**崩了要能被看见**，而不是悄悄没了。 */
export interface PluginState {
  readonly id: PluginId;
  readonly status: PluginStatus;
  /** 非正常收场的原因。`running` / `idle` 时没有这个字段。 */
  readonly reason?: string | undefined;
  readonly startedAt?: number | undefined;
}

export const PLUGIN_ERROR_CODES = [
  'manifest-invalid',
  /** 声明了不认识的能力 / 贡献点 / 激活事件。 */
  'manifest-unknown-capability',
  'plugin-not-found',
  /** 插件试图做一件它没声明的事。 */
  'capability-denied',
  'plugin-crashed',
] as const;
export type PluginErrorCode = (typeof PLUGIN_ERROR_CODES)[number];

export class PluginError extends Error {
  readonly code: PluginErrorCode;
  /** 认识哪些能力 / 贡献点——拼错时唯一能自救的信息。 */
  readonly known: readonly string[];

  constructor(
    code: PluginErrorCode,
    message: string,
    options?: { known?: readonly string[]; cause?: unknown },
  ) {
    super(message, options === undefined ? undefined : { cause: options.cause });
    this.name = 'PluginError';
    this.code = code;
    this.known = options?.known ?? [];
  }
}
