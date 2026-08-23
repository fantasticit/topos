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
  bootKernelPlugins,
  collectExpertPackages,
  createKernelPluginRegistry,
  type KernelPluginExpertContribution,
  type KernelPluginOutcome,
  type LoadedExpertPackage,
  type ToolExtension,
} from '@topos/core';

import { builtinExpertPackages } from '@topos/experts';

import { EXPERT_PACKAGE_DEFAULTS } from './expert-package-defaults.js';
import type { ToposHost } from './host.js';

interface BootState {
  /** 本进程里**已经 import 并 activate 过**的那些。第二轮据它排除。 */
  readonly loaded: Set<string>;
  /** 累积的工具贡献，按加载顺序。**跨轮累积**：第二轮的注册面是新的一份。 */
  readonly tools: ToolExtension[];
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
  /** 串行队列的尾巴。**自己永不 reject**，否则一次失败会把此后每一轮都堵死。 */
  tail: Promise<unknown>;
  /** 全量那一轮的承诺。有值即"这个进程已经全量装过了"。 */
  full?: Promise<void>;
  /** 随仓预制的那批收过了没有。**收第二遍会让每个名字在清单里出现两次。** */
  builtin?: boolean;
}

const states = new WeakMap<ToposHost, BootState>();

function stateOf(host: ToposHost): BootState {
  const found = states.get(host);
  if (found !== undefined) {
    return found;
  }
  const fresh: BootState = {
    loaded: new Set(),
    tools: [],
    experts: [],
    expertPackages: [],
    tail: Promise.resolve(),
  };
  states.set(host, fresh);
  return fresh;
}

/** 本进程里已经装起来的那些。插件页据它说"已装上"，与"已批过"是两回事。 */
export function loadedKernelPluginsOf(host: ToposHost): ReadonlySet<string> {
  return stateOf(host).loaded;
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
): Promise<readonly KernelPluginOutcome[]> {
  const registry = createKernelPluginRegistry();
  const say =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  const result = await bootKernelPlugins({
    layout: host.process.layout,
    registry,
    // **按包绑一份注册面**：收下来的专家要记在贡献者名下，撞车时才说得出该删哪个。
    registryFor: (pluginId) => registry.forPlugin(pluginId),
    ...(host.pluginTrust === undefined ? {} : { confirm: host.pluginTrust }),
    // **本进程装过的不再走一遍**：ESM 模块表按 URL 缓存，重装的现象是集体失败。
    alreadyLoaded: new Set(state.loaded),
    onNotice: (notice) => say(`[topos-host] ${notice.code} ${notice.pluginId}：${notice.message}`),
  });
  for (const outcome of result.outcomes) {
    if (outcome.loaded) {
      state.loaded.add(outcome.id);
    }
  }
  state.tools.push(...registry.toolExtensions);
  state.experts.push(...registry.expertSources);
  /*
   * **顺带问一句「你带专家包吗」**（`topos-expert-market` 第 4 步）。
   *
   * 只问这一轮**真的装起来了**的那些包：没批过的包一个字节都不该被读，包括它的
   * `expert.json`——那份清单里的名字会出现在模型面前，主 agent 的正文还会替换掉
   * 人格那一节。挂在同一轮而不是另起一次发现，因此不多算一遍摘要、也不多问一次授信。
   */
  const found = await collectExpertPackages({
    packages: result.packages.map((pkg) => ({ id: pkg.manifest.id, root: pkg.root })),
    defaults: EXPERT_PACKAGE_DEFAULTS,
  });
  for (const one of found.rejected) {
    // **坏一个不让其余从列表上消失，但留一条痕**：静默跳过等于这个专家人间蒸发，
    // 而用户以为他装上了。
    say(`[topos-host] EXPERT_PACKAGE_INVALID ${one.pluginId}：${one.reason}`);
  }
  state.experts.push(...found.expertSources);
  state.expertPackages.push(...found.packages);
  return result.outcomes;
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
  const found = await builtinExpertPackages(EXPERT_PACKAGE_DEFAULTS);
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
  return state.full.then(() => Object.freeze([...state.tools]));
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
  return state.full.then(() => Object.freeze([...state.experts]));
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
  return state.full.then(() => Object.freeze([...state.expertPackages]));
}

/**
 * 再装一轮，只为**这一轮里新变得可信的那些**。
 *
 * 用户在插件页上点了头，就该当场用得上——让他重启客户端才生效，等于把一次已经
 * 做出的决定拖到下一次启动，而中间那段时间里界面说它"已批准"却什么也没发生。
 */
export function reloadKernelPlugins(host: ToposHost): Promise<readonly KernelPluginOutcome[]> {
  const state = stateOf(host);
  return enqueue(state, async () => bootOnce(host, state));
}
