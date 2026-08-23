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
 * `registry` 仍是泛型参数，本模块一个字段都不读——宿主要往里塞自己的东西，
 * 填上自己的类型即可，这里一行都不用改。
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
import {
  createNodePluginTrustStore,
  discoverKernelPlugins,
  importKernelPluginModule,
} from '../node/kernel-plugins.js';
import type { RejectedKernelPlugin } from '../node/kernel-plugins.js';
import type { ExpertSource } from '../expert/types.js';
import type { ToolExtension } from './tools.js';
import { loadKernelPlugins } from '../plugin/loader.js';
import type {
  KernelPluginOutcome,
  KernelPluginPackage,
  PluginLoadNotice,
} from '../plugin/loader.js';
import { pluginTrustVerdict } from '../plugin/trust.js';
import type { PluginTrustPrompt, PluginTrustVerdict } from '../plugin/trust.js';
import type { KernelPluginRegistrations, PluginId } from '../plugin/types.js';
import { modelVisibleKeys } from '../session/model-visible.js';
import type { AgentHomeLayout } from '../scope/home.js';
import { runInterceptors } from './interceptors.js';

/**
 * 递给每个插件 `activate` 的那份**注册面**。
 *
 * ## 为什么它上面只有工具与专家这两样
 *
 * 清单声明的档位比这多（`plugin/types.ts` 的 `KernelPluginRegistrations`）：工具、
 * 模型可见事件、拦截器、专家、前端入口。**模型可见事件与拦截器在 core 里已经有
 * 全局注册表**
 * （`@topos/core/extension` 的 `registerModelVisibleEvent` / `registerRunInterceptor`），
 * 插件自己 `import` 那个入口就能注册，**而那发生在 `import()` 期、也就是授信闸之后**，
 * 因此这道闸仍然守得住。给它们再造一份收集面，就是第二个事实来源。
 *
 * 只有工具**没有、也不该有**全局表：贡献的工具要受**按运行**的专家白名单裁剪
 * （`composition/agent.ts` 的 `expertScoped`），做成全局表等于让"这次运行有哪些工具"
 * 从配置里答不出来。`@topos/core/extension` 的文件头把这条写死了。于是它只能是
 * 一份**装配期收集面**：插件在 `activate` 里放进来，组合根收好，再经
 * `AgentConfig.toolExtensions` 递进每一次运行。
 *
 * **专家与工具同一条理由**：`ResolvedExpert` 决定一次派生运行的工具面与文件效果
 * 模式，做成全局表就等于"这次运行有哪些专家"从装配里答不出来，而多工作区宿主上
 * 那还意味着把别人的专家发给模型。收下来的是一份 `ExpertSource`，由组合根叠进
 * 那条链（`composition/plugin-experts.ts`）。
 *
 * **前端入口那一档没有注册面，也不该有**：它不是一件"往注册表里加的东西"，
 * 而是一句关于权限的声明，兑现在宿主的资源出口上（`topos-host` 的
 * `plugin-assets.ts`：没声明过就不发可执行 JS）。
 *
 * ## 刻意不收提示词目录
 *
 * 确认卡片上念给用户听的就是清单里那几档名字。收一样卡片上没有的东西，等于让插件
 * 改动模型看到的系统提示词而用户在点头时**从未被告知**——那不是能力缺失，
 * 是把卡片变成装饰。要开这一路，先把它写进清单。
 */
export interface KernelPluginRegistry {
  /**
   * 贡献一批工具。**按运行求值**，因此拿得到这次装配真正在用的那份 `RunContext`
   * 与工具表；写成 `extraTools` 那种预先造好的数组就拿不到。
   */
  addToolExtension(extension: ToolExtension): void;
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

/** 收集面加上它收到的东西。**组合根拿的是这一个**，插件拿到的只有上面那个。 */
export interface KernelPluginRegistrar extends KernelPluginRegistry {
  /** 这一轮装配收到的工具贡献，按插件的加载顺序。 */
  readonly toolExtensions: readonly ToolExtension[];
  /** 这一轮装配收到的专家来源，按插件的加载顺序。 */
  readonly expertSources: readonly KernelPluginExpertContribution[];
  /**
   * 绑到某个插件名下的那一面。**`bootKernelPlugins` 逐个插件调它**。
   *
   * 直接用未绑定的那一面也收得下东西（工具那条路从来如此），只是贡献会记在
   * `(未绑定)` 名下——那是一个刺眼的名字，不是一个看起来正常的缺省。
   */
  forPlugin(pluginId: PluginId): KernelPluginRegistry;
}

/** 没经 `forPlugin` 绑过的贡献记在这个名下。**刻意刺眼**：它出现在错误里就是线索。 */
export const UNBOUND_PLUGIN_ID = '(未绑定)';

/**
 * 造一份注册面。
 *
 * **一个插件都没装时它是空数组而不是 `undefined`**：调用方要能无条件把它展开进
 * `toolExtensions`，一个需要判空的收集面迟早会在某个宿主上被判漏。
 */
export function createKernelPluginRegistry(): KernelPluginRegistrar {
  const toolExtensions: ToolExtension[] = [];
  const expertSources: KernelPluginExpertContribution[] = [];
  const faceOf = (pluginId: PluginId): KernelPluginRegistry => ({
    addToolExtension(extension: ToolExtension): void {
      toolExtensions.push(extension);
    },
    addExpertSource(source: ExpertSource): void {
      expertSources.push({ pluginId, source });
    },
  });
  return {
    ...faceOf(UNBOUND_PLUGIN_ID),
    forPlugin: faceOf,
    get toolExtensions(): readonly ToolExtension[] {
      return Object.freeze([...toolExtensions]);
    },
    get expertSources(): readonly KernelPluginExpertContribution[] {
      return Object.freeze([...expertSources]);
    },
  };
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
   */
  readonly registryFor?: ((pluginId: PluginId) => R) | undefined;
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
  const outcomes = await loadKernelPlugins<R>({
    packages: candidates,
    registry: options.registry,
    ...(options.registryFor === undefined ? {} : { registryFor: options.registryFor }),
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
    }),
    trust: createNodePluginTrustStore({
      layout: options.layout,
      ...(options.ledgerPath === undefined ? {} : { ledgerPath: options.ledgerPath }),
    }),
    ...(options.confirm === undefined ? {} : { confirm: options.confirm }),
    importModule: options.importModule ?? importKernelPluginModule,
    ...(options.onNotice === undefined ? {} : { onNotice: options.onNotice }),
  });

  // **只给装起来的那些**：没批过的包一个字节都不该被读，包括它的 `expert.json`。
  const loaded = new Set(outcomes.filter((one) => one.loaded).map((one) => one.id));
  return Object.freeze({
    outcomes: Object.freeze([...rejected, ...outcomes]),
    packages: Object.freeze(candidates.filter((pkg) => loaded.has(pkg.manifest.id))),
  });
}
