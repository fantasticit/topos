/**
 * 桌面宿主这一侧的**内核级插件装配**：`<home>/plugins/` 里的包 → 授信 → import →
 * 它们贡献的工具，最终经 `run-wiring.ts` 进这一次运行的 `toolExtensions`。
 *
 * ## 为什么是惰性的，而不是启动期就装
 *
 * sidecar 起来那一刻**必须尽快**把 `sidecarHello` 吐给壳（壳在等那一行拿端口），
 * 而装配这条链从头到尾都是异步的（读目录、算摘要、读账本、`import()`）。更要紧的
 * 是：那一刻**一个客户端都还没连上**，没有人可问，因此也没有任何东西可以被批准。
 * 于是装配挂在第一次装配运行上——那时账本里已经有的会被接上，没批过的照旧被拒。
 *
 * 挂在装配上而不是在 `new ToposHost` 里就跑，还因为构造函数是同步的：塞进去只能
 * 得到一个没人 await 的 promise，第一次运行可能赶在插件装好之前开跑，
 * 而现象是"工具时有时无"。
 *
 * ## 一个进程里会装不止一轮
 *
 * 全量那一轮**只跑一次**（`state.full`）：`import()` 的模块表按 URL 缓存，而
 * `activate` 里那些注册大多重名即抛，装第二次的现象是所有插件集体
 * `PLUGIN_LOAD_FAILED`，尽管它们都好好的。
 *
 * 但用户在插件页上批准一个插件之后要**当场**用上它，不该被要求重启客户端。
 * 于是有 {@link reloadKernelPlugins}：再装一轮，把**本进程已经装过的**那些经
 * `alreadyLoaded` 排除在外。两条路共用一条串行队列——两轮同时跑会各 `import()`
 * 一遍同一个包。
 *
 * ## 确认通道
 *
 * 由宿主注入（`HostOptions.pluginTrust`，`main.ts` 接的是 `kernel-trust.ts` 那条），
 * **不是 agent 的 `ask`**：那条通道要等一次运行的应答通道建起来才存在，而插件加载
 * 必须在造 agent 之前；更根本的是，这道闸防的正是"模型给自己装了个插件"，让被防
 * 的一方参与自己的准入流程，等于把审批器交给申请人（全文在 core 的
 * `PluginTrustPrompt` 上）。
 *
 * ## 留痕不走会话事件
 *
 * 加载发生在任何会话建立之前，那时没有日志可写、也没有转录可显示。因此走
 * `stderr`（这个进程唯一的痕迹），形态照抄宿主已有的 `emitUnconfined`：
 * 「这次有一份三方代码拿到了 core 的全部权限」不该只在第一次点头时说一遍。
 */
import {
  activateKernelPluginDefinitions,
  bootKernelPlugins,
  collectExpertPackages,
  createKernelPluginRegistry,
  promptDirectoriesMissedByOpenWorkspace,
  type KernelPluginExpertContribution,
  type KernelPluginDefinition,
  type KernelPluginRegistrar,
  type KernelPluginRegistry,
  type KernelPluginToolContribution,
  type KernelPluginOutcome,
  type LoadedExpertPackage,
  type PromptDirectory,
  type ToolExtension,
} from '@topos/core';

import { builtinExpertPackages } from '@topos/experts';
import { BUILTIN_PLUGIN_MODULES } from '@topos/builtin-plugins';

import { BRAND_NAME } from './brand.js';
import { expertPackageDefaultsOf } from './expert-package-defaults.js';
import { hostPromptDirs } from './user-prompt.js';
import { pluginOwnerEnabled } from './plugin-capability-filter.js';
import { pluginOwnersNeedingRestart } from './plugin-deferral.js';
import { promptFlagsFor } from './kernel-prompt-flags.js';
import type { ToposHost } from './host.js';
import { hostPluginResourceOwners, releaseHostPluginContributions } from './plugin-scopes.js';

/**
 * 一次斜杠命令贡献，记在贡献者名下。
 *
 * **经收集面的类型索引取出来，而不是直接引那个具名类型**：
 * `KernelPluginCommandContribution` 今天不在 `@topos/core` 的转出面上
 * （`composition/index.ts` 只转出了专家那一条同类的），而收集面本身转出了。
 * 索引取到的**就是同一个类型**，不是一份影子——core 那边改了形状，这里当场红。
 * 转出面一开，这一行换成直接引它即可。
 */
type CommandContribution = KernelPluginRegistrar['commands'][number];

/**
 * 一次提示词目录贡献，`origin` 已被注册面改写成贡献者。
 *
 * 取法与上面那一条一字不差（经收集面的类型索引），理由也一样：
 * `KernelPluginPromptContribution` 今天不在 `@topos/core` 的转出面上。
 */
type PromptContribution = KernelPluginRegistrar['promptDirectories'][number];

/** 一条**没赶上**某个已开工作区那次装配的提示词目录。 */
interface PromptDeferral {
  readonly pluginId: string;
  readonly dir: string;
  /** 说给用户听的那一句，三段式。**留痕与将来的界面读的是同一份字符串。** */
  readonly message: string;
}

/**
 * 已经打开的那些工作区**共同**带着的提示词目录。一个都没开过时回 `undefined`。
 *
 * 取**交集**而不是并集：判据是"这条目录有没有哪个开着的工作区没带上"。并集会让一个
 * 装配之后才新建的工作区替此前那些已经错过的工作区打掩护——而用户正在用的恰恰
 * 可能是先开的那一个。
 */
function openWorkspaceDirsOf(
  state: BootState,
): { readonly promptDirs: readonly string[] } | undefined {
  const opened = [...state.openedPromptDirs.values()];
  const first = opened[0];
  if (first === undefined) {
    return undefined;
  }
  const rest = opened.slice(1);
  return { promptDirs: first.filter((dir) => rest.every((dirs) => dirs.includes(dir))) };
}

/**
 * 「这个插件的提示词没赶上」说给用户听的那一句。三段式：发生了什么 / 为什么 / 下一步。
 *
 * **下一步只指一个此刻真的执行得了的动作**（重新启动）：提示词目录在
 * `openWorkspaceContext` 那一刻就定死，而重开一个已经打开的工作区会丢掉正在跑的运行
 * 与会话上下文——界面上没有、也不该有那个按钮。指向一个不存在的位置比不指更糟。
 *
 * 插件标识**挂在「插件」这个名词后面**，不单独抛出去：它是这台机器上那个包的名字，
 * 用户要动的是插件页上的某一张卡片，那句话必须指得出是哪一张。
 */
function promptDeferredReason(pluginId: string): string {
  return (
    `插件「${pluginId}」提供的提示词尚未生效：提示词在工作区打开时一次性载入，` +
    `而当前工作区在该插件启用之前就已打开。请重新启动 ${BRAND_NAME}，` +
    '重启后该插件提供的提示词将随工作区一同载入。'
  );
}

interface BootState {
  /** 本进程里**已经 import 并 activate 过**的那些。第二轮据它排除。 */
  readonly loaded: Set<string>;
  readonly promptDefaults: Record<string, boolean>;
  /**
   * 每一轮装配的那份注册面。**停用一个包时要靠它把进程级表里的东西摘掉**
   * （模型可见事件投影与运行拦截器，`registrar.disposePlugin`）。
   *
   * 攒着而不是只留最后一份：一个进程里会装不止一轮（见文件头），而某个包是在
   * 哪一轮装起来的，停用它的时候没人记得——挨个问一遍最省事，且 `disposePlugin`
   * 对没注册过东西的包是空转。
   */
  readonly registrars: KernelPluginRegistrar[];
  /**
   * 已经报过撞车的那些标志。**第二轮不再报同一条**：重装一轮是为了让刚批准的插件
   * 当场生效，而不是把上一轮那句话再说一遍。
   */
  readonly announcedClashes: Set<string>;
  /**
   * 累积的工具贡献，按加载顺序。**跨轮累积**：第二轮的注册面是新的一份。
   *
   * **带着贡献者的名字存**（`KernelPluginToolContribution`）：停用一个包时要把它的
   * 工具从这份账里过滤掉，而一个裸的函数数组答不出"这件是谁给的"——现象是撤销了
   * 授信、模型手上照样握着那个包的工具。
   */
  readonly tools: KernelPluginToolContribution[];
  /**
   * 累积的专家来源，同样跨轮累积、同样记在贡献者名下。
   *
   * 与工具分开存不是形式：它们进的是 `AgentConfig` 上完全不同的两处，而漏接一样的
   * 现象是**不响**——插件页上它好好的，模型手上没有那个专家。
   */
  readonly experts: KernelPluginExpertContribution[];
  /**
   * 累积的**专家包**：主 agent 的正文、成员的定义、声明过的自带技能目录。
   *
   * 与 `experts` 分开存不是形式：那一份是「模型按名派得动的东西」，这一份还含着
   * 两样它装不下的——**主 agent 的人格**（走 `AgentConfig.expert.definition`）与
   * **自带技能**（走命名空间那一层）。合成一份的话，第 5 步那个数字就没有出处。
   */
  readonly expertPackages: LoadedExpertPackage[];
  /**
   * 累积的**斜杠命令**贡献，同样跨轮累积、同样记在贡献者名下。
   *
   * 与工具、专家分开存的理由一字不差：它进的是控制面上的另一条方法
   * （`plugin-command-rpc.ts`），而漏接的现象同样是**不响**——插件页上那个包好好的，
   * 用户敲 `/deploy` 什么都不会发生。撞名裁决不在这里（跨插件才判得出来），
   * 这里只负责一条不漏地攒着。
   */
  readonly commands: CommandContribution[];
  /**
   * 累积的**提示词目录**贡献，同样跨轮累积、同样记在贡献者名下。
   *
   * 与上面几档分开存的理由多一层：这一档进的是 `openWorkspaceContext` 的 `promptDirs`
   * ——**一个只在打开工作区那一刻存在的入口**。工具与专家累在这里，下一次运行就生效；
   * 这一档累在这里，只对**此后才打开的**工作区生效。差额由 {@link missedByOpenWorkspace}
   * 算出来，不是靠谁记得。
   */
  readonly promptDirs: PromptContribution[];
  /**
   * 已经说出去的那些"没赶上"。**按 `<插件 id> <目录>` 去重**：装配一个进程里会跑
   * 不止一轮（`reloadKernelPlugins`），而每一轮都会把此前累积的那些重新算一遍
   * ——不去重的现象是同一句话在留痕里出现 N 次，N 等于用户批准过几个插件。
   */
  readonly deferrals: PromptDeferral[];
  /**
   * 每个已打开的工作区**当时实际带着的**那份提示词目录（只记路径）。
   *
   * **住在这里而不是 `ToposHost` 上**：它唯一的读者是上面那两档的差额计算，而宿主
   * 那个类已经顶到 `max-lines` 的 500 行。放在这里还顺带说清了它的身份——它不是
   * 宿主的状态，是"这一轮装配相对于已经发生过的那些装配错过了什么"的账本。
   */
  readonly openedPromptDirs: Map<string, readonly string[]>;
  /** 串行队列的尾巴。**自己永不 reject**，否则一次失败会把此后每一轮都堵死。 */
  tail: Promise<unknown>;
  /** 全量那一轮的承诺。有值即"这个进程已经全量装过了"。 */
  full?: Promise<void>;
  /** 随仓预制的那批收过了没有。**收第二遍会让每个名字在清单里出现两次。** */
  builtin?: boolean;
  /** 已由随仓 catalog 激活的官方插件；与预制专家不是同一批资产。 */
  readonly builtinPlugins: Set<string>;
  /** 已授信但需要新进程作用域才可完整生效；不能被另一轮批准顺带复活。 */
  readonly deferred: Set<string>;
  builtinReady?: Promise<void>;
}

const states = new WeakMap<ToposHost, BootState>();

function stateOf(host: ToposHost): BootState {
  const found = states.get(host);
  if (found !== undefined) {
    return found;
  }
  const fresh: BootState = {
    loaded: new Set(),
    promptDefaults: {},
    registrars: [],
    announcedClashes: new Set(),
    tools: [],
    experts: [],
    expertPackages: [],
    commands: [],
    promptDirs: [],
    deferrals: [],
    openedPromptDirs: new Map(),
    builtinPlugins: new Set(),
    deferred: new Set(),
    tail: Promise.resolve(),
  };
  states.set(host, fresh);
  return fresh;
}

/** 所有发现波次共享同一个owner注册表，冲突不能借重新发现绕过。 */
function registryOf(host: ToposHost, state: BootState): KernelPluginRegistrar {
  const existing = state.registrars[0];
  if (existing) {
    return existing;
  }
  const say =
    host.onPluginNotice ??
    ((line: string) => {
      process.stderr.write(`${line}\n`);
    });
  const registry = createKernelPluginRegistry({ onFabricated: fabricatedProjectionSink(say) });
  state.registrars.push(registry);
  return registry;
}

function appendNew<T>(target: T[], source: readonly T[]): void {
  for (const item of source) {
    if (!target.includes(item)) {
      target.push(item);
    }
  }
}

/** host 只接收 catalog 定义，不 import 任一官方插件，也不复制插件协议。 */
export async function registerBuiltinKernelPlugins(
  host: ToposHost,
  definitions: readonly KernelPluginDefinition<KernelPluginRegistry>[],
): Promise<void> {
  const state = stateOf(host);
  const pending = definitions.filter((one) => !state.builtinPlugins.has(one.manifest.id));
  if (pending.length === 0) {
    return;
  }
  const registry = registryOf(host, state);
  const active = new Set(
    await activateKernelPluginDefinitions(registry, pending, {
      provenance: 'builtin',
      onFailure: ({ pluginId, error }) => {
        const message = `[topos-host] PLUGIN_ACTIVATION_FAILED ${pluginId}: ${String(error)}`;
        if (host.onPluginNotice) {
          host.onPluginNotice(message);
        } else {
          process.stderr.write(`${message}\n`);
        }
      },
    }),
  );
  for (const definition of pending) {
    if (!active.has(definition.manifest.id)) {
      continue;
    }
    state.builtinPlugins.add(definition.manifest.id);
    state.loaded.add(definition.manifest.id);
    for (const section of definition.manifest.registers.prompts) {
      state.promptDefaults[section.when.replace(/^!/, '')] = false;
    }
  }
  appendNew(state.tools, registry.toolExtensions);
  appendNew(state.experts, registry.expertSources);
  appendNew(state.commands, registry.commands);
  appendNew(state.promptDirs, registry.promptDirectories);
}

/** 官方代码不走交互授信，因此可以且必须在工作区提示词首次载入前完成激活。 */
export function ensureBuiltinKernelPlugins(host: ToposHost): Promise<void> {
  const state = stateOf(host);
  state.builtinReady ??= registerBuiltinKernelPlugins(host, BUILTIN_PLUGIN_MODULES);
  return state.builtinReady;
}

export function kernelPluginPromptDefaultsOf(host: ToposHost): Readonly<Record<string, boolean>> {
  return { ...stateOf(host).promptDefaults };
}

export function disposeHostKernelPlugins(host: ToposHost): void {
  const state = states.get(host);
  if (state === undefined) {
    return;
  }
  for (const registrar of state.registrars) {
    registrar.dispose();
  }
  states.delete(host);
}

/** 每轮运行消费统一贡献面；宿主只按 capability id 过滤，不认识插件领域。 */
export async function kernelPluginRuntimeContextsOf(
  host: ToposHost,
  enabledCapabilities: ReadonlySet<string>,
): Promise<KernelPluginRegistrar['runtimeContexts']> {
  const state = stateOf(host);
  state.full ??= enqueue(state, async () => {
    await fullBoot(host, state);
  });
  await state.full;
  const capabilities = state.registrars.flatMap((registrar) => registrar.capabilities);
  return Object.freeze(
    state.registrars.flatMap((registrar) =>
      registrar.runtimeContexts.filter((owned) =>
        capabilities
          .filter((capability) => capability.pluginId === owned.pluginId)
          .every((capability) => enabledCapabilities.has(capability.contribution.id)),
      ),
    ),
  );
}

type RuntimeRegistrarView = Pick<
  KernelPluginRegistrar,
  'capabilities' | 'controlMethods' | 'processLifecycles' | 'diagnostics' | 'scopedServices'
>;

/** 控制面、process lifecycle 与诊断共用同一份只读聚合视图。 */
export async function kernelPluginRuntimeRegistrarOf(
  host: ToposHost,
): Promise<RuntimeRegistrarView> {
  const state = stateOf(host);
  state.full ??= enqueue(state, async () => {
    await fullBoot(host, state);
  });
  await state.full;
  return Object.freeze({
    get capabilities() {
      return Object.freeze(state.registrars.flatMap((one) => one.capabilities));
    },
    get controlMethods() {
      return Object.freeze(state.registrars.flatMap((one) => one.controlMethods));
    },
    get processLifecycles() {
      return Object.freeze(state.registrars.flatMap((one) => one.processLifecycles));
    },
    get diagnostics() {
      return Object.freeze(state.registrars.flatMap((one) => one.diagnostics));
    },
    get scopedServices() {
      return Object.freeze(state.registrars.flatMap((one) => one.scopedServices));
    },
  });
}

export function kernelPluginCapabilitiesOf(host: ToposHost): KernelPluginRegistrar['capabilities'] {
  return Object.freeze(stateOf(host).registrars.flatMap((one) => one.capabilities));
}

/** 本进程里已经装起来的那些。插件页据它说"已装上"，与"已批过"是两回事。 */
export function loadedKernelPluginsOf(host: ToposHost): ReadonlySet<string> {
  return stateOf(host).loaded;
}

export function kernelPluginRestartRequired(host: ToposHost, owner: string): boolean {
  return stateOf(host).deferred.has(owner);
}

/**
 * 这台机器上装着的插件各自的**提示词标志**，交给 `run-wiring.ts` 并进
 * `promptContext.flags`。
 *
 * ## 为什么算在这里而不是算在装配里
 *
 * 装配**按运行**发生（每提交一次算一遍），而撞车那句话是关于"这台机器上装了什么"的
 * ——算在装配里就等于每提交一次把同一句话再说一遍。这里与工具、专家同一条路：
 * 同一个 `state.full` 承诺，因此不多起一遍 `import()`、也不多问一次授信。
 *
 * **与 `kernelPluginToolsOf` 走同一轮**，理由与专家那一问一字不差：分两轮装的话，
 * 同一个进程里会有两份"已装上"的说法，而它们迟早不一致。
 */
export function kernelPluginPromptFlagsOf(
  host: ToposHost,
): Promise<Readonly<Record<string, boolean>>> {
  const state = stateOf(host);
  state.full ??= enqueue(state, async () => {
    await fullBoot(host, state);
  });
  return state.full.then(() => promptFlagsFor(host, state, kernelPluginCapabilitiesOf(host)));
}

/**
 * 按**此刻已经装起来的那批**算一次标志，并把没报过的撞车报出去。
 *
 * 每次问都重算而不是缓存一份：第二轮批准的插件也要有自己的标志
 * （`reloadKernelPlugins`），而缓存一份的现象是"刚批准的那个插件的提示词永远不生效"。
 */
/**
 * 凭空拼出来的那几段，**摘一份**给留痕用。
 *
 * 有上限：一个坏掉的投影器可以生成任意长的正文，而这条留痕最后落进的是一份有上限的
 * 轮转日志——让它把别的线索挤出去，等于用一条告警毁掉这份日志。
 */
export const FABRICATED_DIGEST_MAX = 200;

function fabricatedDigest(fabricated: readonly string[]): string {
  const joined = fabricated.map((one) => JSON.stringify(one)).join('、');
  return joined.length <= FABRICATED_DIGEST_MAX
    ? joined
    : `${joined.slice(0, FABRICATED_DIGEST_MAX)}…（后续内容已省略）`;
}

/**
 * **投影伪造告警的出口。**
 *
 * 守卫本身一直是接上的（插件的投影器没有不套的选项），但 `onFabricated` 从前两个组合根
 * 都传空参：三方插件的投影器凭空拼接正文时，那条事件被**静默**丢出模型可见历史。
 * 降级本身是对的（抛错会打死整次会话重建），可用户看到的现象是「这个插件装了，但它
 * 那类事件在会话回放里时有时无」，而排障需要的材料一样都没留下。
 *
 * **只报 `key` 与被凭空拼出来的那几段，不把 `event` 原样打出去**：那是一条会话事件，
 * 正文里可能带着用户的提示词，而这条留痕的去处包括插件页。被凭空拼出来的那几段是插件
 * 自己造的字、不是用户的——它们恰好也是定位问题唯一真正需要的东西。
 */
export function fabricatedProjectionSink(
  say: (line: string) => void,
): (notice: { readonly key: string; readonly fabricated: readonly string[] }) => void {
  return (notice) => {
    say(
      `[topos-host] PLUGIN_PROJECTION_FABRICATED ${notice.key}：` +
        `该插件为这类事件生成的展示内容中，有 ${String(notice.fabricated.length)} 处文字` +
        '在事件本身中找不到出处，本次已跳过该事件的展示，以免把凭空生成的内容当作运行记录。' +
        `找不到出处的内容为：${fabricatedDigest(notice.fabricated)}。` +
        '请联系该插件的提供方修正；在此之前，该类事件不会出现在会话回放中。',
    );
  };
}

/** 排一轮装配。**串行**：两轮同时跑会各 `import()` 一遍同一个包。 */
function enqueue<T>(state: BootState, job: () => Promise<T>): Promise<T> {
  const running = state.tail.then(job, job);
  state.tail = running.then(
    () => undefined,
    () => undefined,
  );
  return running;
}

async function bootOnce(
  host: ToposHost,
  state: BootState,
  deferScopes = false,
): Promise<readonly KernelPluginOutcome[]> {
  const say =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  const registry = registryOf(host, state);
  const result = await bootKernelPlugins({
    layout: host.process.layout,
    registry,
    // **按包绑一份注册面**：收下来的专家要记在贡献者名下，撞车时才说得出该删哪个。
    registryFor: (pluginId) => registry.forPlugin(pluginId),
    ...(host.pluginTrust === undefined ? {} : { confirm: host.pluginTrust }),
    // **本进程装过的不再走一遍**：ESM 模块表按 URL 缓存，重装的现象是集体失败。
    alreadyLoaded: new Set([...state.loaded, ...state.deferred]),
    onNotice: (notice) => say(`[topos-host] ${notice.code} ${notice.pluginId}：${notice.message}`),
  });
  const delayed = deferScopes
    ? pluginOwnersNeedingRestart(
        registry,
        new Set(result.outcomes.filter((one) => one.loaded).map((one) => one.id)),
      )
    : new Set<string>();
  const outcomes = result.outcomes.map((outcome) => {
    if (outcome.loaded) {
      if (delayed.has(outcome.id)) {
        registry.disposePlugin(outcome.id);
        state.deferred.add(outcome.id);
        return {
          id: outcome.id,
          loaded: false,
          reason: `插件已获批准。其后台资源需要重新启动 ${BRAND_NAME} 后才能完整启用。`,
        };
      }
      state.loaded.add(outcome.id);
    }
    return outcome;
  });
  appendNew(state.tools, registry.toolExtensions);
  appendNew(state.experts, registry.expertSources);
  appendNew(state.commands, registry.commands);
  appendNew(state.promptDirs, registry.promptDirectories);
  /*
   * **算完当场说**：这一句是关于"这一轮装配相对于已经打开的那些工作区错过了什么"，
   * 而那个"已经打开的"集合此后只会变大——晚一步问，答案就变了。
   */
  announceMissedPromptDirs(state, say);
  /*
   * **顺带问一句「你带专家包吗」**（`topos-expert-market` 第 4 步）。
   *
   * 只问这一轮**真的装起来了**的那些包：没批过的包一个字节都不该被读，包括它的
   * `expert.json`——那份清单里的名字会出现在模型面前，主 agent 的正文还会替换掉
   * 人格那一节。挂在同一轮而不是另起一次发现，因此不多算一遍摘要、也不多问一次授信。
   */
  const found = await collectExpertPackages({
    packages: result.packages
      .filter((pkg) => state.loaded.has(pkg.manifest.id))
      .map((pkg) => ({ id: pkg.manifest.id, root: pkg.root })),
    defaults: expertPackageDefaultsOf(host),
  });
  for (const one of found.rejected) {
    // **坏一个不让其余从列表上消失，但留一条痕**：静默跳过等于这个专家人间蒸发，
    // 而用户以为他装上了。
    say(`[topos-host] EXPERT_PACKAGE_INVALID ${one.pluginId}：${one.reason}`);
  }
  state.experts.push(...found.expertSources);
  state.expertPackages.push(...found.packages);
  return outcomes;
}

/**
 * 把"哪些提示词目录没赶上"算出来、记下来，并**逐个插件**说一句。
 *
 * 逐个插件而不是合并成一条：插件页要把话摆到对应那一张卡片上，而一条合并留痕只
 * 挂得住其中一个包。同一个插件贡献多个目录时也只说一句——用户要做的动作只有一个，
 * 说几遍不会让它变得更可执行。
 */
function announceMissedPromptDirs(state: BootState, say: (line: string) => void): void {
  const missed = promptDirectoriesMissedByOpenWorkspace(
    openWorkspaceDirsOf(state),
    state.promptDirs,
  );
  const known = new Set(state.deferrals.map((one) => `${one.pluginId} ${one.dir}`));
  const said = new Set(state.deferrals.map((one) => one.pluginId));
  for (const one of missed) {
    if (known.has(`${one.pluginId} ${one.dir}`)) {
      continue;
    }
    const message = promptDeferredReason(one.pluginId);
    state.deferrals.push({ ...one, message });
    if (!said.has(one.pluginId)) {
      said.add(one.pluginId);
      say(`[topos-host] PLUGIN_PROMPT_DEFERRED ${one.pluginId}：${message}`);
    }
  }
}

/**
 * **随仓预制的那批专家包**，只在全量那一轮收一次。
 *
 * 排在插件之前收，于是它们的名字在专家清单里领先；真撞名时 `pluginLayer` 会抛
 * （`PLUGIN_EXPERT_SHADOWED`），不会有人静默顶掉谁。
 *
 * 它们**不过授信账本**，理由整段写在 `@topos/experts` 的文件头（同一批性质的字节
 * 不能有两个答案；账本防的那条物理路径在安装包里不成立；纯数据不进加载链）。
 * 内容闸一条都没免：清单与正文仍走同两个闸集解析器，工具面仍由本宿主的
 * `EXPERT_PACKAGE_DEFAULTS` 给。
 *
 * 只在第二轮之后不再重收（`state.builtin`）：重装一轮是为了"刚批准的插件当场生效"，
 * 而这一批与授信无关，收第二遍只会让每个名字在清单里出现两次。
 */
async function bootBuiltinExperts(host: ToposHost, state: BootState): Promise<void> {
  if (state.builtin) {
    return;
  }
  state.builtin = true;
  const say =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  const found = await builtinExpertPackages(expertPackageDefaultsOf(host));
  for (const one of found.rejected) {
    // 预制的读不出来是**我们自己的**手滑，比第三方那一条更该喊出来。
    say(`[topos-host] BUILTIN_EXPERT_PACKAGE_INVALID ${one.pluginId}：${one.reason}`);
  }
  state.experts.push(...found.expertSources);
  state.expertPackages.push(...found.packages);
}

/**
 * 全量那一轮：**先收随仓预制的那批，再走插件那条链**。
 *
 * 顺序是有意的：预制的名字在专家清单里领先，而真撞名时 `pluginLayer` 会抛，
 * 谁都顶不掉谁。
 */
async function fullBoot(host: ToposHost, state: BootState): Promise<void> {
  await ensureBuiltinKernelPlugins(host);
  await bootBuiltinExperts(host, state);
  await bootOnce(host, state);
}

/**
 * 这台机器上装着的内核插件贡献的工具。**第一次调用时真的去装，此后共用同一份。**
 *
 * 承诺**在 await 之前就记进状态里**：`run-wiring.ts` 是按运行调用的，而两次提交
 * 可以并发；先 await 再记的话，两次并发装配会各 `import()` 一遍。
 */
export function kernelPluginToolsOf(host: ToposHost): Promise<readonly ToolExtension[]> {
  const state = stateOf(host);
  state.full ??= enqueue(state, async () => {
    await fullBoot(host, state);
  });
  // 账里带着贡献者的名字，交出去的是一张干净的工具表——归属只在撤销时用得上。
  return state.full.then(async () => {
    const enabled = await pluginOwnerEnabled(host, kernelPluginCapabilitiesOf(host));
    return Object.freeze(
      state.tools.filter((one) => enabled(one.pluginId)).map((one) => one.extension),
    );
  });
}

/**
 * 这台机器上装着的内核插件贡献的**专家来源**。
 *
 * 与 {@link kernelPluginToolsOf} 走同一轮装配（同一个 `state.full` 承诺），
 * 因此它不会多起一遍 `import()`，也不会多问一次授信。分两轮装的话，同一个进程里
 * 会有两份"已装上"的说法，而它们迟早不一致。
 */
export function kernelPluginExpertsOf(
  host: ToposHost,
): Promise<readonly KernelPluginExpertContribution[]> {
  const state = stateOf(host);
  state.full ??= enqueue(state, async () => {
    await fullBoot(host, state);
  });
  return state.full.then(async () => {
    const enabled = await pluginOwnerEnabled(host, kernelPluginCapabilitiesOf(host));
    return Object.freeze(state.experts.filter((one) => enabled(one.pluginId)));
  });
}

/**
 * 这台机器上装着的**专家包**。与上面两问走同一轮装配（同一个 `state.full` 承诺）。
 *
 * 消费者有两个，各取所需：`run-wiring.ts` 取自带技能（第 5 步的作用域），
 * `control.ts` 取那个数字（技能页上「另有 N 个技能随已装专家提供」）。
 */
export function kernelExpertPackagesOf(host: ToposHost): Promise<readonly LoadedExpertPackage[]> {
  const state = stateOf(host);
  state.full ??= enqueue(state, async () => {
    await fullBoot(host, state);
  });
  return state.full.then(async () => {
    const enabled = await pluginOwnerEnabled(host, kernelPluginCapabilitiesOf(host));
    return Object.freeze(state.expertPackages.filter((one) => enabled(one.pluginId)));
  });
}

/**
 * 这台机器上装着的内核插件贡献的**斜杠命令**（未经撞名裁决的原始贡献）。
 *
 * 与上面三问走同一轮装配（同一个 `state.full` 承诺），理由一字不差：分两轮装的话，
 * 同一个进程里会有两份"已装上"的说法，而它们迟早不一致。
 *
 * **回的是原始贡献而不是最终那张表**：撞名要跨插件、还要吃这台机器上的技能名单，
 * 那是 `plugin-command-rpc.ts` 的事。在这里就裁的话，"名单从哪来"这个问题会被
 * 埋进装配层，而它的答案按宿主而不同。
 */
export function kernelPluginCommandsOf(host: ToposHost): Promise<readonly CommandContribution[]> {
  const state = stateOf(host);
  state.full ??= enqueue(state, async () => {
    await fullBoot(host, state);
  });
  return state.full.then(() => Object.freeze([...state.commands]));
}

/**
 * 这一刻**已经装起来的**那些插件贡献的提示词目录。
 *
 * ## 为什么是同步的，而且**刻意不触发装配**
 *
 * 调用点是 `host.ts` 的 `workspaceOf` / `createWorkspace`，而客户端进门第一件事
 * `workspace.list` 会把每个工作区都开一遍。在那里 `await` 一轮装配的后果有两层：
 *
 *  1. **授信确认被顶到一个还没有人可问的时刻**——而那一问要走客户端此刻正在等的
 *     同一条通道，等于把 `workspace.list` 的应答压在一个可能永不发生的事件上；
 *  2. sidecar 起来那一刻必须尽快答话，装配这条链从头到尾都是异步的（见文件头）。
 *
 * 于是这里的语义是"**这一刻装好了多少就带多少**"。差额不是被忽略了：它由
 * {@link kernelPluginPromptDeferralsOf} 算出来并被说出去。
 */
export function kernelPluginPromptDirsOf(host: ToposHost): readonly PromptDirectory[] {
  return Object.freeze(stateOf(host).promptDirs.map((one) => one.directory));
}

/**
 * 打开一个工作区时**实际带上**的那份提示词目录，并把它记进账本。
 *
 * **`host.ts` 的 `workspaceOf` / `createWorkspace` 两处调它，那是 `promptDirs` 在整个
 * 桌面端的唯一落点。**宿主自己那几个排在前面、插件贡献的排在后面：order 区间已经把
 * 三方圈在 [50, 89]，顺序只在同 order 撞上时才说话，而那时先来的该是仓内那几节。
 *
 * 记账不是可选项：`promptDirs` 在 `openWorkspaceContext` 那一刻就定死，之后往收集面里
 * 再加多少个目录，这个工作区都不会重读。不记下来，"这个插件的提示词这一轮没赶上"
 * 在本进程里就没有任何一处答得出来——而那正是静默降级的定义。
 */
export function workspacePromptDirs(
  host: ToposHost,
  workspaceId: string,
): readonly PromptDirectory[] {
  const state = stateOf(host);
  const dirs = [...hostPromptDirs(host.process.home), ...state.promptDirs.map((o) => o.directory)];
  state.openedPromptDirs.set(
    workspaceId,
    dirs.map((one) => one.dir),
  );
  return dirs;
}

/**
 * 那些**没赶上**已开工作区那次装配的提示词目录，连同说给用户听的那一句。
 *
 * ## 它为什么必须存在
 *
 * `promptDirs` 在 `openWorkspaceContext` 那一刻就定死，此后往收集面里再加多少个目录，
 * 已开的那个工作区都不会重读——那个插件的提示词节对它**永远不生效，且不报错**。
 * 这是本轮唯一没能消掉的降级，裁决写在 `topos-plugin-open-surface` design 第五节：
 * **明说，不假装生效。**
 *
 * 让宿主自己去重开工作区是错的：重开会丢掉会话上下文与正在跑的运行，那不是一次
 * 装配有资格做的决定。因此这里交出去的是一件**事实**，不是一次修复。
 *
 * **今天的消费者只有留痕那一条**（`onPluginNotice`，与 `PLUGIN_PROMPT_CONFLICT` 同一条
 * 通道）。把它摆到插件页那张卡片上要动 `kernel-trust.ts` 的 `KernelPluginRow`，
 * 那一步还没做——这一格是**接上了但还没接到界面**，不是已完成。
 */
export function kernelPluginPromptDeferralsOf(host: ToposHost): readonly PromptDeferral[] {
  return Object.freeze([...stateOf(host).deferrals]);
}

/**
 * 再装一轮，只为**这一轮里新变得可信的那些**。
 *
 * 用户在插件页上点了头，就该当场用得上——让他重启客户端才生效，等于把一次已经
 * 做出的决定拖到下一次启动，而中间那段时间里界面说它"已批准"却什么也没发生。
 */
export function reloadKernelPlugins(host: ToposHost): Promise<readonly KernelPluginOutcome[]> {
  const state = stateOf(host);
  return enqueue(state, async () => bootOnce(host, state, true));
}

/**
 * 停用一个包在**本进程里**留下的东西：这一轮之后模型就见不到它了。
 *
 * ## 摘得掉的与摘不掉的
 *
 * 摘得掉：工具、专家、专家包、斜杠命令（都记着贡献者，从这份跨轮的账里过滤掉），
 * 以及它注册进**进程级表**的模型可见事件投影与运行拦截器（`disposePlugin`，逐轮
 * 问一遍——某个包是在哪一轮装起来的没人记得，而对没注册过东西的包它是空转）。
 * `loaded` 也要删：不删的话下一轮 `alreadyLoaded` 还把它当"已经装过"，用户重新
 * 批准时它反而装不回来。
 *
 * **摘不掉的一样要说出来，不许假装**：
 *
 *  - **已经 import 的代码**。ESM 模块表按 URL 缓存，那个包的顶层早跑过了——它起过
 *    的定时器、打开的句柄、改过的全局对象都还在。只有重启才清得掉。
 *  - **提示词节**。它在 `openWorkspaceContext` 那一刻就定死（与
 *    `PLUGIN_PROMPT_DEFERRED` 是同一件事的两个方向），已经打开的工作区不会重读。
 *
 * 因此这里返回一份**据实的清单**，由控制面转给界面去说。
 *
 * ## 它必须排进那条串行队列
 *
 * 装配那两条路都走 `enqueue`（见文件头："两条路共用一条串行队列"），这一条也不
 * 例外——而且它是**最不能例外**的那一条，因为它是一道安全闸。
 *
 * （**不是"`BootState` 的每一次变更都走队列"**：`workspacePromptDirs` 就在队列外
 * 同步改 `openedPromptDirs`。那一格记的是"哪个工作区带走了哪些目录"，与装配抢不到
 * 一起；别把这条不变式说得比事实强，后来人会照着它做错判断。）
 *
 * 不排队的后果有两种，都实测得出来，且都没有任何一处会报错：
 *
 *  1. **停用被装配盖掉。** 用户提交第一句话触发全量装配（读目录、算全树摘要、
 *     `import()`，是秒级的），装配读账本在前；这中间用户在插件页点停用 → 账本
 *     记录删掉、贡献账里空转 → 装配跑完，把这个包的工具 push 回 `state.tools`、
 *     把它加回 `state.loaded`、把拦截器注册回进程级表。**账本上已撤销，进程里
 *     全须全尾地跑着。**
 *  2. **停用被那次待兑现的许可复活。** `approveKernelPlugin` 先往 `staged` 表里
 *     放一次点头才去 reload；若 reload 在飞时对同一个包点停用，在飞的装配走到
 *     `confirmKernelPlugin` 仍从 `staged` 里拿到那次点头，随后
 *     `plugin/loader.ts` 的 `gate` 把账本记录写回去——撤销只生效了一半：进程里
 *     摘干净了，账本却说它 trusted，重启之后它照常载入。
 *
 * **撤账本因此也排在这条队列里**（`revokeLedger` 这个入参就是为它开的），
 * 不只是摘贡献。只清 `staged` 挡不住第二条：那只堵到 `confirm` 被调用之前那一段，
 * 一旦 `gate` 已经拿到 `true`，紧接着的 `trust.approve(record)` 照样把记录写回去。
 * 两件事一起排进队列之后，那一轮装配要么整个在撤销之前、要么整个在之后。
 *
 * **这一条由用例守着**：`test/kernel-revoke.test.ts` 的「撤销不会被那一轮装配把工具
 * 写回去」——它把门停在 `confirm` 返回 `true` 之后，同时断言工具表**与账本**两面。
 * 少了账本那半个断言就没有区分力（把 `revokeLedger` 挪出队列，只看工具表照样绿）。
 */
export function revokeKernelPluginContributions(
  host: ToposHost,
  pluginId: string,
  revokeLedger: () => Promise<void>,
): Promise<{ readonly wasLoaded: boolean; readonly hadPromptDirs: boolean }> {
  const state = stateOf(host);
  return enqueue(state, async () => {
    // **撤账本也在队列里**：见上，只摘贡献挡不住那一轮装配把记录写回去。
    await revokeLedger();
    const owners = hostPluginResourceOwners(
      host,
      pluginId,
      state.registrars.flatMap((one) => one.capabilities),
    );
    const result = dropContributions(state, pluginId);
    for (const owner of owners) {
      if (owner !== pluginId) {
        dropContributions(state, owner);
      }
    }
    await releaseHostPluginContributions(host, owners);
    return result;
  });
}

function dropContributions(
  state: BootState,
  pluginId: string,
): { readonly wasLoaded: boolean; readonly hadPromptDirs: boolean } {
  const wasLoaded = state.loaded.delete(pluginId);
  state.deferred.delete(pluginId);
  const hadPromptDirs = state.promptDirs.some((one) => one.pluginId === pluginId);
  drop(state.tools, (one) => one.pluginId === pluginId);
  drop(state.experts, (one) => one.pluginId === pluginId);
  drop(state.expertPackages, (one) => one.pluginId === pluginId);
  drop(state.commands, (one) => one.pluginId === pluginId);
  drop(state.promptDirs, (one) => one.pluginId === pluginId);
  for (const registrar of state.registrars) {
    registrar.disposePlugin(pluginId);
  }
  return { wasLoaded, hadPromptDirs };
}

/** 初始化失败只停用故障插件及其传递能力依赖；其余插件继续运行。 */
export async function isolateKernelPluginFailure(
  host: ToposHost,
  pluginId: string,
  error: unknown,
): Promise<void> {
  const state = stateOf(host);
  const pending = hostPluginResourceOwners(
    host,
    pluginId,
    state.registrars.flatMap((one) => one.capabilities),
  );
  for (const owner of pending) {
    dropContributions(state, owner);
    const message = `[topos-host] PLUGIN_SCOPE_FAILED ${owner}: ${String(error)}`;
    if (host.onPluginNotice) {
      host.onPluginNotice(message);
    } else {
      process.stderr.write(`${message}\n`);
    }
  }
  await releaseHostPluginContributions(host, pending);
}

/**
 * 就地删掉数组里命中的那些。
 *
 * **就地**是必须的：这几份账是 `BootState` 上的 `readonly` 字段（引用不可换），
 * 而它们同时被 `kernelPluginToolsOf` 那几个闭包读着。换一个新数组只会让这里的
 * 过滤对那边不可见——现象是撤销之后工具照旧在。
 */
function drop<T>(list: T[], hit: (one: T) => boolean): void {
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (hit(list[index] as T)) {
      list.splice(index, 1);
    }
  }
}
