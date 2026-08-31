/**
 * 组合根：把**内核级插件**装进本次进程。
 *
 * 这里是这条链唯一被接起来的地方——发现（磁盘）、授信账本（磁盘）、加载顺序（纯逻辑）
 * 三件东西各自都不认识对方，`bootKernelPlugins` 是把它们拼成一句话的那一行：
 *
 * > **磁盘上有这些包 → 哪些是你批过的 → 批过的那些才 import 进来。**
 *
 * ## 为什么在组合根
 *
 * `createNodePluginTrustStore` 是一个具体实现的工厂，按本仓的规矩它只能在这里被调用
 * （`test/composition/seam-construction.test.ts` 静态扫描强制，且包的运行时入口
 * 根本不导出这类工厂）。宿主拿到的是这个装配函数，不是那个工厂——**包外没有第二个
 * 装配点**，因此也没有第二种"账本落在哪"的答案。
 *
 * ## 注册表的形状不归这里定
 *
 * `registry` 仍是泛型参数，宿主要往里塞自己的东西，填上自己的类型即可，
 * 这里一行都不用改。**唯一的例外是一枚符号**（`BIND_PACKAGE_ROOT`），而那枚符号
 * 只可能盖在本模块自己发出去的那一面上：认它等于只认自己的东西，不是去猜宿主
 * 那份注册面长什么样。
 *
 * 本模块同时给出一份**缺省的注册面**（{@link createKernelPluginRegistry}），
 * 两件事不冲突：泛型说的是"本模块不解释它"，缺省说的是"两个宿主别各造一份"。
 * 各造一份的后果不是难看——同一个插件在命令行与桌面上收到两个形状不同的
 * `registry`，于是插件作者要写两套 `activate`，而没有任何一处会报错。
 *
 * ## 确认发生在哪一层
 *
 * `confirm` 由宿主给，**不是 agent 的 `ask`**——理由写在 `plugin/trust.ts` 的
 * `PluginTrustPrompt` 上（时序上那条通道还不存在；而且这道闸防的正是模型自己）。
 * 不给就什么都不加载：没有人可问，就没有人点过头。
 */
import path from 'node:path';

import {
  createNodePluginTrustStore,
  discoverKernelPlugins,
  importKernelPluginModule,
} from '../node/kernel-plugins.js';
import type { RejectedKernelPlugin } from '../node/kernel-plugins.js';
import type { ExpertSource } from '../expert/types.js';
import type { AgentConfig } from './agent.js';
import type { RunContext } from './run.js';
import type { ToolExtension } from './tools.js';
import { loadKernelPlugins } from '../plugin/loader.js';
import type {
  KernelPluginOutcome,
  KernelPluginPackage,
  PluginLoadNotice,
} from '../plugin/loader.js';
import { pluginTrustVerdict } from '../plugin/trust.js';
import type { PluginTrustPrompt, PluginTrustVerdict } from '../plugin/trust.js';
import type { PluginCommand } from '../plugin/commands.js';
import type { KernelPluginRegistrations, PluginId } from '../plugin/types.js';
import type { PromptDirectory } from '../prompt/watch.js';
import type { Disposer } from '../registry/index.js';
import { modelVisibleKeys, type FabricatedProjectionNotice } from '../session/model-visible.js';
import type { Projection } from '../session/model-visible.js';
import type { AgentHomeLayout } from '../scope/home.js';
import { KernelPluginContribError, pluginPromptDirectory } from './kernel-plugin-contrib.js';
import { runInterceptors, type RunInterceptor } from './interceptors.js';
import { createVerticalPluginRegistry } from './kernel-plugin-vertical-registry.js';
import { registryDisposal } from './kernel-plugin-registry-disposal.js';
import { globalPluginFace } from './kernel-plugin-global-face.js';
import type {
  KernelPluginDefinition,
  OwnedPluginCliCommand,
  OwnedPluginContribution,
  OwnedPluginControlMethod,
  PluginCapability,
  PluginCliCommand,
  PluginControlMethod,
  PluginDiagnostic,
  PluginEventPresentation,
  PluginProcessContext,
  PluginProcessLifecycle,
  PluginRuntimeContextContribution,
  PluginRuntimePatch,
  PluginRuntimeServices,
  PluginScopedService,
} from './plugin-contributions.js';
import type { ExtensionReplayPayloadProjector } from '../extension/replay-payload.js';

export type KernelPluginProcessContext = PluginProcessContext;

function mergePluginRuntimePatch(config: AgentConfig, patch: PluginRuntimePatch): AgentConfig {
  return {
    ...config,
    ...(patch.expert === undefined ? {} : { expert: { ...config.expert, ...patch.expert } }),
    ...(patch.runtimeWritableRoots === undefined
      ? {}
      : {
          runtimeWritableRoots: [
            ...(config.runtimeWritableRoots ?? []),
            ...patch.runtimeWritableRoots,
          ],
        }),
    ...(patch.extraWritableRoots === undefined
      ? {}
      : {
          extraWritableRoots: [...(config.extraWritableRoots ?? []), ...patch.extraWritableRoots],
        }),
    toolExtensions: [...(config.toolExtensions ?? []), ...(patch.toolExtensions ?? [])],
    toolFinalizers: [...(config.toolFinalizers ?? []), ...(patch.toolFinalizers ?? [])],
    ...(patch.boundaryForTools === undefined
      ? {}
      : {
          boundaryForTools: (
            tools: Parameters<NonNullable<AgentConfig['boundaryForTools']>>[0],
          ) => {
            const previous = config.boundaryForTools?.(tools) ?? config.boundary;
            const next = patch.boundaryForTools!(tools);
            return (subject) => previous?.(subject) ?? next(subject);
          },
        }),
    agentExtensions: [...(config.agentExtensions ?? []), ...(patch.agentExtensions ?? [])],
    extensions: { ...config.extensions, ...patch.extensions },
    promptContext: {
      ...config.promptContext,
      flags: { ...config.promptContext?.flags, ...patch.promptFlags },
      vars: { ...config.promptContext?.vars, ...patch.promptVars },
    },
  };
}

/** 两个组合根共用的运行贡献安装器；顺序稳定，后贡献只覆盖自己声明的键。 */
export async function applyKernelPluginRuntimeContexts(
  contexts: readonly OwnedPluginContribution<PluginRuntimeContextContribution>[],
  run: RunContext,
  initial: AgentConfig,
  services: PluginRuntimeServices,
): Promise<AgentConfig> {
  let config = initial;
  for (const owned of contexts) {
    const scope = services.scope?.forPlugin?.(owned.pluginId);
    const ownedServices = scope ? { ...services, scope, onDispose: scope.onDispose } : services;
    // 运行贡献有显式注册顺序；并发会让补丁覆盖顺序变成竞态。
    // eslint-disable-next-line no-await-in-loop
    const patch = await (scope?.install
      ? scope.install(async () =>
          owned.contribution.contribute({ run, config, services: ownedServices }),
        )
      : owned.contribution.contribute({ run, config, services: ownedServices }));
    config = mergePluginRuntimePatch(config, patch);
  }
  return config;
}

/**
 * 插件模块唯一运行时贡献面。所有贡献由 registrar 绑定 canonical owner，
 * 提示词、工具、控制、生命周期与诊断统一收集，disposePlugin 同步全摘。
 * UI 有独立浏览器注册面；运行时 manifest 只声明其可用资源与权限。
 * 模型事件与拦截器复用已有底层注册表，不另造事实来源。
 */
export interface KernelPluginRegistry {
  /**
   * 贡献一批工具。**按运行求值**，因此拿得到这次装配真正在用的那份 `RunContext`
   * 与工具表；写成 `extraTools` 那种预先造好的数组就拿不到。
   */
  addToolExtension(extension: ToolExtension): void;
  /**
   * 贡献一个**提示词目录**。
   *
   * 插件递进来的 `origin` **一律被丢弃并改写成本插件**，不是"校验它写对没有"：
   * 一个自称 `{ kind: 'core' }` 的插件目录能让它的正文落到 order 0–39——包括
   * 安全约束节之前，而那一路今天一个字都不报。
   *
   * 节 id 必须带 `<净化过的插件 id>.` 前缀，不带即拒（`assertSectionIdPrefixed`）：
   * 撞上核心的节 id 时 `register` 直接抛，谁先注册谁活，而顺序是目录枚举顺序。
   */
  addPromptDirectory(dir: PromptDirectory): void;
  /**
   * 贡献一条**模型可见事件**的投影规则。
   *
   * 投影器**一律被套上守卫**（`guardModelVisibleProjector`），插件没有不套的选项：
   * 每投一次当场跑 `fabricatedStrings`，凭空拼接即把这一次投影降级成"投影器不在场"。
   * 不套的后果不是"投出来的东西丑一点"——**是那段正文重建不出来**：包被卸载、禁用、
   * 或摘要变了的那一刻，它就从模型历史里永久消失，而日志里根本没有它。
   */
  addModelVisibleEvent<E>(type: string, project: (event: E) => Projection): void;
  /**
   * 贡献一条**运行拦截器**。
   *
   * 来源在这里被显式传死。`registerRunInterceptor` 的 origin 参数有缺省值（落回内置），
   * 而缺省一旦在这条路上生效，插件拦截器会静默注册成内置、order 区间闸完全不响。
   *
   * **拦截器是这六样里最危险的一样**：它改写每一条进模型的消息，而它的注入不写日志。
   * 区间闸（`>= 100`）挡的只是"抢内置的座次"，挡不住它改内容——那一条今天没有闸，
   * 是全开放的既定代价，记在 change 的「已知口子」里。
   */
  addRunInterceptor(interceptor: RunInterceptor): void;
  /**
   * 贡献一条**斜杠命令**。
   *
   * 动作是闭集两条（`send` / `insert`），最终产生的都是"用户输入"——那本来就该进
   * 模型历史、该写会话日志，因此 `repl/commands.ts` 那条铁律的两个"不"（不进历史、
   * 不写日志）说的是**命令本身**被拦下，不受影响。
   *
   * 收下来只是**登记**：撞不撞名要跨插件才判得出来，那是装配那一层的事
   * （`resolvePluginCommands`）。
   */
  addSlashCommand(command: PluginCommand): void;
  /**
   * 贡献一批**专家**（`topos-expert-market` D2：专家就是插件，不另造分发机制）。
   *
   * ## 为什么这一样必须在这里，而不是又一张全局表
   *
   * 与工具同一条理由：专家决定的是一次派生运行的**工具面与文件效果模式**
   * （`composition/agent.ts` 的 `expertScoped`），做成进程级全局表就等于"这次运行
   * 有哪些专家"从装配里答不出来——而多工作区宿主上，那还意味着把别人的专家发给模型。
   *
   * ## 交的是来源，不是一个目录
   *
   * 插件与 core 同进程同权限，它自己读盘、自己解压、自己从内存里吐都行；core 不去
   * 猜"专家在你包里的哪个目录"。**收下来的是一份 `ExpertSource`**，与工作区那层、
   * 用户级那层、包自带那层是同一种东西，因此叠加链一行都不用为它改。
   *
   * **它不绕开授信**：`activate` 跑在授信闸之后，没批过的包压根走不到这一句。
   */
  addExpertSource(source: ExpertSource): void;
  addCapability(capability: PluginCapability): void;
  addControlMethod(method: PluginControlMethod): void;
  addCliCommand(command: PluginCliCommand): void;
  addProcessLifecycle(lifecycle: PluginProcessLifecycle): void;
  addDiagnostic(diagnostic: PluginDiagnostic): void;
  addEventPresentation(presentation: PluginEventPresentation): void;
  addScopedService(service: PluginScopedService): void;
  addRuntimeContext(context: PluginRuntimeContextContribution): void;
  addExtensionReplayPayload(eventType: string, projector: ExtensionReplayPayloadProjector): void;
}

/**
 * 一次工具贡献，**记在贡献者名下**。
 *
 * 四档收集面里它此前是唯一一个裸的（`ToolExtension` 直接进数组），而另外三档的
 * 理由对它一字不差地成立：撞车时用户要做的动作是删掉某个包，"有人撞了"这句话得
 * 指得出该删哪个。
 *
 * 少了归属还多丢一样东西：**停用一个插件时它的工具摘不掉**。宿主的 `state.tools`
 * 是跨轮累积的一个裸数组，撤销授信之后模型手上照样握着那个包的工具——而这一档
 * 插件与 core 同进程、同权限、不受沙箱限制。
 */
export interface KernelPluginToolContribution {
  readonly pluginId: PluginId;
  readonly extension: ToolExtension;
}

/** 一次专家贡献，**记在贡献者名下**。 */
export interface KernelPluginExpertContribution {
  /**
   * 哪个包带来的。
   *
   * 记名字不是为了好看：两个插件带来同名专家时，用户要做的动作是**删掉其中一个包**，
   * 而"有人撞了"这句话指不出该删哪个。由加载器按包绑（`registryFor`），
   * 不靠插件自报——自报的那份在撞车时恰恰最不可信。
   */
  readonly pluginId: PluginId;
  readonly source: ExpertSource;
}

/** 一条命令贡献，**记在贡献者名下**：撞名时用户要删的是一个包，那句话得指得出名字。 */
export interface KernelPluginCommandContribution {
  readonly pluginId: PluginId;
  readonly command: PluginCommand;
}

/** 一个提示词目录贡献，**记在贡献者名下**（同上，且它还带着已被改写的 origin）。 */
export interface KernelPluginPromptContribution {
  readonly pluginId: PluginId;
  readonly directory: PromptDirectory;
}

/** 收集面加上它收到的东西。**组合根拿的是这一个**，插件拿到的只有上面那个。 */
export interface KernelPluginRegistrar extends KernelPluginRegistry {
  hasPlugin(pluginId: PluginId): boolean;
  /** 这一轮装配收到的工具贡献，按插件的加载顺序，**各自记着是谁给的**。 */
  readonly toolExtensions: readonly KernelPluginToolContribution[];
  /** 这一轮装配收到的专家来源，按插件的加载顺序。 */
  readonly expertSources: readonly KernelPluginExpertContribution[];
  /**
   * 这一轮收到的提示词目录，`origin` 已被改写成贡献者。
   *
   * **是收集面而不是全局表**，与工具、专家同一条理由：提示词目录由组合根在
   * `openWorkspaceContext` 那一刻拼进 `promptDirs`，做成全局表就等于"这次运行装了
   * 哪些节"从装配里答不出来。
   */
  readonly promptDirectories: readonly KernelPluginPromptContribution[];
  /** 这一轮收到的斜杠命令。撞名判定跨插件，由装配层做（`resolvePluginCommands`）。 */
  readonly commands: readonly KernelPluginCommandContribution[];
  readonly capabilities: readonly OwnedPluginContribution<PluginCapability>[];
  readonly controlMethods: readonly OwnedPluginControlMethod[];
  readonly cliCommands: readonly OwnedPluginCliCommand[];
  readonly processLifecycles: readonly OwnedPluginContribution<PluginProcessLifecycle>[];
  readonly diagnostics: readonly OwnedPluginContribution<PluginDiagnostic>[];
  readonly eventPresentations: readonly OwnedPluginContribution<PluginEventPresentation>[];
  readonly scopedServices: readonly OwnedPluginContribution<PluginScopedService>[];
  readonly runtimeContexts: readonly OwnedPluginContribution<PluginRuntimeContextContribution>[];
  /**
   * 把本轮往**进程级表**里加的东西全部摘掉（模型可见事件 + 拦截器）。
   *
   * 同时清空全部收集贡献；没有全局副作用的纯工具、命令与能力 owner 也必须退场。
   * 而这两样进了，插件被禁用/卸载时不摘，历史会话的重放与每一次运行的拦截链都还
   * 挂着一个不存在的包。**幂等**。
   */
  dispose(): void;
  /**
   * 把**某一个插件**往进程级表里加的东西摘掉。
   *
   * 与 {@link dispose} 是两件事：那一个是"这一轮装配整个作废"，这一个是"停用其中
   * 一个包"——同一轮里装起来的别的包一个都不该受牵连。没有这条，宿主停用插件时
   * 要么撤不干净（那个包的拦截器还改写着每一条进模型的消息），要么把无辜的包
   * 一起摘掉。
   *
   * **同时摘除该 owner 的全部收集面**；组合根
   * 自己的账（宿主跨轮累积的那一份由宿主自己过滤）。**幂等**，摘一个没注册过
   * 东西的包是空转。
   */
  disposePlugin(pluginId: PluginId): void;
  /**
   * 绑到某个插件名下的那一面。**`bootKernelPlugins` 逐个插件调它**。
   *
   * 直接用未绑定的那一面也收得下东西（工具那条路从来如此），只是贡献会记在
   * `(未绑定)` 名下——那是一个刺眼的名字，不是一个看起来正常的缺省。
   *
   * **`packageRoot` 给了才认得出包根下的相对提示词目录**（`{ dir: 'prompts' }`）。
   * 不给不是坏掉：相对路径照旧被那道形状判拒下，错误里带着插件 id。
   * `bootKernelPlugins` 自己会把根接上（见 {@link BIND_PACKAGE_ROOT}），
   * 因此宿主那行 `registryFor: (id) => registrar.forPlugin(id)` 一个字都不用改。
   */
  forPlugin(
    pluginId: PluginId,
    packageRoot?: string,
    activation?: { readonly provenance?: 'builtin' },
  ): KernelPluginRegistry;
}

/** 没经 `forPlugin` 绑过的贡献记在这个名下。**刻意刺眼**：它出现在错误里就是线索。 */
export const UNBOUND_PLUGIN_ID = '(未绑定)';

/**
 * 把包根接到一份**本模块自己发出去的**注册面上。
 *
 * ## 为什么要一枚符号，而不是让宿主把根转发下来
 *
 * 两个组合根写的都是 `registryFor: (pluginId) => registry.forPlugin(pluginId)`——那行
 * lambda 只转发一个 id。给 `registryFor` 加一个包根参数，修的只是"将来记得转发的那些
 * 宿主"，今天这两个照旧把相对路径拒到底。而**包根是运行时已知的事实**：让每个宿主
 * 各自记得转发一次，与让每个插件作者各自用 `import.meta.url` 现算一次，是同一种外包。
 *
 * 于是由 `bootKernelPlugins` 在拿到那一面之后自己把根接上。认的是这枚符号而不是
 * "它有没有 `addPromptDirectory` 这个方法"：**只认自己盖过章的东西**——泛型 `R` 的
 * 形状仍然不归本模块解释，宿主换一份自己的注册面，这里原样放行，一个字段都不碰。
 */
const BIND_PACKAGE_ROOT = Symbol('topos.kernelPlugin.bindPackageRoot');

interface PackageRootBindable {
  readonly [BIND_PACKAGE_ROOT]: (packageRoot: string) => KernelPluginRegistry;
}

/** 接得上就返回接好根的那一面，接不上原样返回。**不复制、不改写传进来的对象。** */
function bindPackageRoot<R>(registry: R, packageRoot: string): R {
  const bindable = registry as unknown as Partial<PackageRootBindable> | null | undefined;
  const bind = bindable?.[BIND_PACKAGE_ROOT];
  return typeof bind === 'function' ? (bind(packageRoot) as unknown as R) : registry;
}

/**
 * 相对提示词目录里**不许出现的东西**：与 `entry` / `registers.ui` 同一条规矩
 * （`plugin/manifest.ts` 的 `escapesPackageRoot`）。
 *
 * 拼到包根上之前就判，不是拼完再判：`path.join` 会把 `..` 规范化掉，
 * `join(<root>, '../../etc')` 得到的是一个**形状完全合法**的包外绝对路径——不越界、
 * 不含 `..`、下游那道形状判一个字都不会说。
 */
function relativeDirDefect(dir: string): string | undefined {
  if (dir.includes('\\')) {
    return '含 \\ 分隔符（包根下的相对路径一律用 /）';
  }
  const segments = dir.split('/');
  return segments.some((one) => one === '' || one === '.' || one === '..')
    ? '含空段或 . / .. 段'
    : undefined;
}

/**
 * 把插件递进来的目录变成一条**绝对路径**。
 *
 * 三条分支各有各的理由：
 *
 *  - **绝对路径原样放行**：宿主自己算好的目录就是绝对的，再拼一次会得到
 *    `<root>/<root>/prompts`——形状合法、不越界、一路畅通，直到打开工作区时读不动；
 *  - **相对路径拼包根**：这是本函数存在的全部理由，见 `BIND_PACKAGE_ROOT` 上那段；
 *  - **没有包根**（`forPlugin(id)` 直接取的那一面）**原样放行**：这里不知道该拼到
 *    哪儿，编一个（比如进程的工作目录）正是"按谁的工作目录解析"这个真问题本身。
 *    交给下游那道形状判去说"不是绝对路径"，那句话带着插件 id。
 */
function promptDirUnderRoot(
  pluginId: PluginId,
  packageRoot: string | undefined,
  dir: string,
): string {
  if (packageRoot === undefined || dir.trim() === '' || path.isAbsolute(dir)) {
    return dir;
  }
  const defect = relativeDirDefect(dir);
  if (defect !== undefined) {
    throw new KernelPluginContribError(
      pluginId,
      `插件 ${pluginId} 贡献的提示词目录 ${JSON.stringify(dir)} ${defect}：` +
        '它要么是包根下的相对路径，要么是一条绝对路径——与入口、前端入口同一条规矩，' +
        '否则这个包就能拿包外的文件冒充自己的提示词，而那些正文每一次请求都会发给模型。',
    );
  }
  return path.join(packageRoot, dir);
}

export interface KernelPluginRegistryOptions {
  /**
   * 某个插件的投影器凭空拼接、于是这一次投影被降级时，报上来。
   *
   * **缺席即"没人看"，不是崩溃**——与 `config.events` 同一条纪律。宿主不给出口，
   * 后果是降级照做但没人知道；给了，就能在插件页上说清是哪个包的哪条事件。
   */
  readonly onFabricated?: ((notice: FabricatedProjectionNotice) => void) | undefined;
  /** 核心宿主已经占用的顶层命令；插件注册同名命令时当场拒绝。 */
  readonly reservedCliCommands?: readonly string[] | undefined;
}

export function createKernelPluginRegistry(
  options: KernelPluginRegistryOptions = {},
): KernelPluginRegistrar {
  const toolExtensions: KernelPluginToolContribution[] = [];
  const expertSources: KernelPluginExpertContribution[] = [];
  const promptDirectories: KernelPluginPromptContribution[] = [];
  const commands: KernelPluginCommandContribution[] = [];
  const vertical = createVerticalPluginRegistry(options);
  /**
   * 进了进程级表的那两样，摘除句柄攒在这里，**按贡献者分组**。
   *
   * 分组不是为了好看：停用一个包时只有它自己该退场，而一整包 disposer 只答得出
   * "全摘还是不摘"。
   */
  const disposers = new Map<PluginId, Disposer[]>();

  const remember = (pluginId: PluginId, off: Disposer): void => {
    disposers.set(pluginId, [...(disposers.get(pluginId) ?? []), off]);
  };

  const faceOf = (
    pluginId: PluginId,
    packageRoot?: string,
    activation?: { readonly provenance?: 'builtin' },
  ): KernelPluginRegistry & PackageRootBindable => ({
    ...vertical.forPlugin(pluginId),
    ...globalPluginFace(pluginId, options, remember, activation),
    addToolExtension(extension: ToolExtension): void {
      toolExtensions.push({ pluginId, extension });
    },
    addExpertSource(source: ExpertSource): void {
      expertSources.push({ pluginId, source });
    },
    addPromptDirectory(dir: PromptDirectory): void {
      const resolved = { ...dir, dir: promptDirUnderRoot(pluginId, packageRoot, dir.dir) };
      promptDirectories.push({ pluginId, directory: pluginPromptDirectory(pluginId, resolved) });
    },
    addSlashCommand(command: PluginCommand): void {
      commands.push({ pluginId, command });
    },
    /** 见 {@link BIND_PACKAGE_ROOT}：同一个插件，换一面接好了包根的。 */
    [BIND_PACKAGE_ROOT]: (packageRootOfPlugin: string): KernelPluginRegistry =>
      faceOf(pluginId, packageRootOfPlugin, activation),
  });

  return {
    ...faceOf(UNBOUND_PLUGIN_ID),
    forPlugin: faceOf,
    get toolExtensions(): readonly KernelPluginToolContribution[] {
      return Object.freeze([...toolExtensions]);
    },
    get expertSources(): readonly KernelPluginExpertContribution[] {
      return Object.freeze([...expertSources]);
    },
    get promptDirectories(): readonly KernelPluginPromptContribution[] {
      return Object.freeze([...promptDirectories]);
    },
    get commands(): readonly KernelPluginCommandContribution[] {
      return Object.freeze([...commands]);
    },
    get capabilities(): readonly OwnedPluginContribution<PluginCapability>[] {
      return vertical.capabilities;
    },
    get controlMethods(): readonly OwnedPluginControlMethod[] {
      return vertical.controlMethods;
    },
    get cliCommands(): readonly OwnedPluginCliCommand[] {
      return vertical.cliCommands;
    },
    get processLifecycles(): readonly OwnedPluginContribution<PluginProcessLifecycle>[] {
      return vertical.processLifecycles;
    },
    get eventPresentations() {
      return vertical.eventPresentations;
    },
    get diagnostics(): readonly OwnedPluginContribution<PluginDiagnostic>[] {
      return vertical.diagnostics;
    },
    get scopedServices(): readonly OwnedPluginContribution<PluginScopedService>[] {
      return vertical.scopedServices;
    },
    get runtimeContexts(): readonly OwnedPluginContribution<PluginRuntimeContextContribution>[] {
      return vertical.runtimeContexts;
    },
    ...registryDisposal(
      disposers,
      [toolExtensions, expertSources, promptDirectories, commands],
      vertical,
    ),
  };
}

export { installKernelPluginProcess } from './plugin-process.js';

/** 内置 catalog 与运行时加载器共用的原子 activate。 */
export async function activateKernelPluginDefinition(
  registrar: KernelPluginRegistrar,
  definition: KernelPluginDefinition<KernelPluginRegistry>,
  activation?: { readonly provenance?: 'builtin' },
): Promise<void> {
  const pluginId = definition.manifest.id;
  if (registrar.hasPlugin(pluginId)) {
    throw new KernelPluginContribError(pluginId, '同一插件已激活，不能覆盖正在生效的贡献。');
  }
  try {
    await definition.activate(registrar.forPlugin(pluginId, undefined, activation));
  } catch (error: unknown) {
    registrar.disposePlugin(pluginId);
    throw error;
  }
}

export interface KernelPluginBootOptions<R> {
  readonly layout: AgentHomeLayout;
  /** 递给每个插件的注册面。形状由扩展注册表那一侧定，本模块不解释也不校验。 */
  readonly registry: R;
  /**
   * **按插件绑一份注册面**（缺省不绑，每个插件拿同一个 `registry`）。
   *
   * 缺省注册面的用法是 `registryFor: (id) => registrar.forPlugin(id)`——不绑的后果
   * 不是坏掉，是贡献全记在 `(未绑定)` 名下，撞车时说不出该删哪个包。
   *
   * **第二个参数是包根**，为的是宿主自己那份注册面也用得上它。**缺省注册面不需要
   * 宿主转发这一个参数**：本函数拿到那一面之后自己把根接上（见
   * {@link BIND_PACKAGE_ROOT}），因此两个组合根那行只转发 id 的 lambda 一个字不用改。
   */
  readonly registryFor?: ((pluginId: PluginId, packageRoot: string) => R) | undefined;
  /** 宿主自己的确认路径。**不给就一个都不加载。** */
  readonly confirm?: PluginTrustPrompt | undefined;
  readonly onNotice?: ((notice: PluginLoadNotice) => void) | undefined;
  /**
   * 怎么把入口变成模块。缺省是真的动态导入（`node/kernel-plugins.ts` 那一份，
   * 全仓唯一把三方代码拉进本进程的地方）。做成可替换的只为用例，产线不该给它。
   */
  readonly importModule?: ((entryPath: string) => Promise<unknown>) | undefined;
  /** 授信账本落点，缺省 `<AGENT_HOME>/users/plugin-trust.json`。必须在保护区里。 */
  readonly ledgerPath?: string | undefined;
  /**
   * 这一轮**跳过哪些 id**。缺省一个都不跳。
   *
   * 名字写死了它唯一正当的用途：**这个进程里已经装过它了**。刻意不做成一个泛用的
   * 白名单谓词——那种口子会被拿来当"只装我想装的那几个"，而那正是一条绕开发现
   * 的路（磁盘上多出来的那个包从此在留痕里一个字都不出现）。
   *
   * 为什么需要它：一个进程里会装第二轮（桌面端的用户在插件页上又批了一个，
   * 当场把新批的接上）。ESM 的模块表按 URL 缓存，第二轮对已装过的那些拿到的是
   * 同一份实例，而 `activate` 里那些往全局表的注册**大多重名即抛**——现象是所有
   * 插件在第二轮集体 `PLUGIN_LOAD_FAILED`，尽管它们都好好的。
   */
  readonly alreadyLoaded?: ReadonlySet<PluginId> | undefined;
  /** 自定义注册面在 activate 失败时如何按插件回滚。 */
  readonly rollbackPlugin?: ((pluginId: PluginId) => void | Promise<void>) | undefined;
}

export interface KernelPluginBootResult {
  readonly outcomes: readonly KernelPluginOutcome[];
  /**
   * 这一轮**真的装起来了**的那些包（id + 包根 + 摘要）。
   *
   * 有它才谈得上"顺带看看这个包带不带专家"（`collectExpertPackages`）：那件事需要
   * 包根，而组合根手里只有一份 id。**刻意只给装起来的那些**——没批过的包一个字节
   * 都不该被读，包括它的 `expert.json`：那份清单里的名字会出现在模型面前。
   *
   * 也刻意**不复用 `surveyKernelPlugins`** 去补这份信息：那一句的单价是逐包 hash
   * 整棵树（含 `node_modules/`，实测全量 17 包 166 ms），而这一轮刚刚算过一遍。
   */
  readonly packages: readonly KernelPluginPackage[];
}

/**
 * 普查里的一条：**一个候选包，加上"我批过它没有"**。
 *
 * 字段就是确认卡片上那几行，且**每一条都是机器事实**：id、它在磁盘上的哪个目录、
 * 这一刻的内容摘要、它声明要注册的名字、以及内容变了时上次批的是哪一份。
 * 刻意没有插件自述的一句话——清单里根本没有那个字段（`KernelPluginManifest` 的
 * 裁决），让被审查的一方在卡片上自我介绍等于把说服用户的措辞交给它。
 */
export interface KernelPluginSurveyEntry {
  readonly id: PluginId;
  readonly root: string;
  readonly digest: string;
  readonly registers: KernelPluginRegistrations;
  readonly verdict: PluginTrustVerdict;
}

export interface KernelPluginSurvey {
  readonly entries: readonly KernelPluginSurveyEntry[];
  /** 连清单都没读出来的那些。**列出来**：看不见就修不动。 */
  readonly rejected: readonly RejectedKernelPlugin[];
}

/**
 * 问一句「盘上有哪些内核插件、哪些是我批过的」，**一行插件代码都不执行**。
 *
 * ## 它为什么必须与加载分成两个函数
 *
 * 界面要在用户点头**之前**把机器事实摆出来。若这件事只能顺带着加载做，那就成了
 * "先跑起来再问要不要跑"——而 `import()` 会执行插件的顶层代码，那句话在物理上
 * 等同于"跑完了再问"。发现、算摘要、查账本三件事全都不需要执行任何插件代码，
 * 因此它们本来就该是一个独立的、无副作用的问句。
 *
 * ## 账本坏了照样抛
 *
 * 与 `parseTrustLedger` 同一条规矩：来路不明的授信状态不退化成"没批过"。界面拿到
 * 的是异常，于是它说得出"账本坏了"，而不是画出一屏"全都没批过"——后者正是攻击者
 * 想要的中间态（先把账本弄坏，再赌用户对着一屏待批项挨个点同意）。
 */
/**
 * 把一次点头**收回去**：账本上删掉这个 id 的记录。
 *
 * 与 {@link surveyKernelPlugins} 同族，理由也一样——**转出的是这个动作，不是
 * `createNodePluginTrustStore` 那个工厂**（转出工厂就等于在包外开了第二个写账本
 * 的入口，而这份账本是整道闸的地基，两个写入点必然漂移）。宿主要的从来不是一个
 * store，是"把这条记录撤掉"这件事。
 *
 * **幂等**：账本里本来就没有这条记录时什么都不做。撤销一个没批过的包不是错误，
 * 它本来就处在"已停用"这个状态。
 *
 * **它只管账本**。撤销之后那个包在**本进程里**留下的东西（已经 import 的代码、
 * 已经注册进进程级表的拦截器与事件投影、已经攒进装配账的工具与专家）不归它管——
 * 那些是组合根自己的账，由组合根摘（桌面端是 `revokeKernelPluginContributions`）。
 * 混在一起的话，这一层就要认识"一次装配长什么样"，而它连装没装过都不知道。
 */
export async function revokeKernelPluginTrust(options: {
  readonly layout: AgentHomeLayout;
  readonly ledgerPath?: string | undefined;
  readonly pluginId: PluginId;
}): Promise<void> {
  const trust = createNodePluginTrustStore({
    layout: options.layout,
    ...(options.ledgerPath === undefined ? {} : { ledgerPath: options.ledgerPath }),
  });
  await trust.revoke(options.pluginId);
}

export async function surveyKernelPlugins(options: {
  readonly layout: AgentHomeLayout;
  readonly ledgerPath?: string | undefined;
  /**
   * **只普查这一个 id**，缺省普查整个插件目录。
   *
   * 给这条入口的理由是代价而不是口味：普查的单价是**逐包 hash 整棵树**（含
   * `node_modules/`）。只关心一个包的调用方（资源那条路：`plugin-assets.ts`）
   * 若走全量，一次请求就替 N 个没人问起的包各算了一遍摘要——N 倍放大全落在
   * sidecar 那一条事件循环上，而同一条循环还在跑控制面。
   *
   * **收窄的是范围，不是判据**：答出来的那个包，摘要仍然按它此刻的全部内容算，
   * 授信仍然查同一本账本。这与"把判定结果缓存起来"有本质区别——后者是按时间开的
   * 免确认窗口，这条不开任何窗口。
   */
  readonly pluginId?: PluginId | undefined;
}): Promise<KernelPluginSurvey> {
  const found = await discoverKernelPlugins(options.layout.pluginsDir, {
    ...(options.pluginId === undefined ? {} : { only: options.pluginId }),
  });
  const trust = createNodePluginTrustStore({
    layout: options.layout,
    ...(options.ledgerPath === undefined ? {} : { ledgerPath: options.ledgerPath }),
  });
  const records = await trust.read();
  return Object.freeze({
    entries: Object.freeze(
      found.packages.map((pkg) =>
        Object.freeze({
          id: pkg.manifest.id,
          root: pkg.root,
          digest: pkg.digest,
          registers: pkg.manifest.registers,
          verdict: pluginTrustVerdict(records, pkg.manifest.id, pkg.digest),
        }),
      ),
    ),
    rejected: found.rejected,
  });
}

/**
 * 装配并加载。**返回逐条结局**，而不是一个"成功了几个"的数字——一个没起来的插件
 * 要能被指着名字问"它为什么没起来"。
 *
 * 清单坏掉、摘要算不出来的那些**不会静默消失**：它们连候选都算不上，因此走不到
 * 授信那一步，但照样各留一条痕。静默跳过等于这个插件从此人间蒸发，而用户以为它装上了。
 */
export async function bootKernelPlugins<R>(
  options: KernelPluginBootOptions<R>,
): Promise<KernelPluginBootResult> {
  const found = await discoverKernelPlugins(options.layout.pluginsDir);
  const rejected = found.rejected.map((one): KernelPluginOutcome => {
    options.onNotice?.({
      pluginId: one.id,
      level: 'error',
      code: 'PLUGIN_LOAD_FAILED',
      message: `插件 ${one.id}（${one.root}）连清单都没读出来，这次没有加载：${one.reason}`,
    });
    return { id: one.id, loaded: false, code: one.code, reason: one.reason };
  });

  const skip = options.alreadyLoaded;
  const candidates =
    skip === undefined
      ? found.packages
      : found.packages.filter((pkg) => !skip.has(pkg.manifest.id));
  const candidateRegistrar = options.registry as unknown as Partial<KernelPluginRegistrar>;
  const rollbackPlugin =
    options.rollbackPlugin ??
    (typeof candidateRegistrar.disposePlugin === 'function'
      ? (pluginId: PluginId): void => candidateRegistrar.disposePlugin?.(pluginId)
      : undefined);
  const outcomes = await loadKernelPlugins<R>({
    packages: candidates,
    registry: options.registry,
    /*
     * **包根在这里接上**，而不是指望宿主把它转发下来：两个组合根写的都是
     * `(pluginId) => registry.forPlugin(pluginId)`，那行 lambda 转发不了第二个参数。
     * 接不上的注册面（宿主自带的那种）原样放行，见 `bindPackageRoot`。
     */
    registryFor: (pluginId, packageRoot) =>
      bindPackageRoot(
        options.registryFor?.(pluginId, packageRoot) ?? options.registry,
        packageRoot,
      ),
    /*
     * **对账**：把 core 那两张全局表接给加载器，让它在每个插件前后各取一次快照。
     *
     * 这是"确认卡片上那句声明作不作数"唯一的落点。它拦不住任何东西（内核插件与
     * core 同权限，声明本来就不是运行期强制），它只负责出声——够不着的两半
     * （懒注册、工具没有全局表）写在 `GlobalRegistrationSnapshot` 上。
     */
    globalRegistrations: () => ({
      events: modelVisibleKeys(),
      interceptors: runInterceptors().map((one) => one.id),
      capabilities: candidateRegistrar.capabilities?.map((one) => one.contribution.id) ?? [],
      control: candidateRegistrar.controlMethods?.map((one) => one.contribution.name) ?? [],
      cli: candidateRegistrar.cliCommands?.map((one) => one.command.name) ?? [],
      lifecycle: candidateRegistrar.processLifecycles?.map((one) => one.contribution.id) ?? [],
      diagnostics: candidateRegistrar.diagnostics?.map((one) => one.contribution.id) ?? [],
      services: candidateRegistrar.scopedServices?.map((one) => one.contribution.key) ?? [],
      runtime: candidateRegistrar.runtimeContexts?.map((one) => one.contribution.id) ?? [],
      presentations: candidateRegistrar.eventPresentations?.map((one) => one.contribution.id) ?? [],
    }),
    trust: createNodePluginTrustStore({
      layout: options.layout,
      ...(options.ledgerPath === undefined ? {} : { ledgerPath: options.ledgerPath }),
    }),
    ...(options.confirm === undefined ? {} : { confirm: options.confirm }),
    importModule: options.importModule ?? importKernelPluginModule,
    ...(rollbackPlugin === undefined ? {} : { rollbackPlugin }),
    ...(options.onNotice === undefined ? {} : { onNotice: options.onNotice }),
  });

  // **只给装起来的那些**：没批过的包一个字节都不该被读，包括它的 `expert.json`。
  const loaded = new Set(outcomes.filter((one) => one.loaded).map((one) => one.id));
  return Object.freeze({
    outcomes: Object.freeze([...rejected, ...outcomes]),
    packages: Object.freeze(candidates.filter((pkg) => loaded.has(pkg.manifest.id))),
  });
}
