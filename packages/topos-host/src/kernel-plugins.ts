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
  createKernelPluginRegistry,
  type KernelPluginExpertContribution,
  type KernelPluginOutcome,
  type ToolExtension,
} from '@topos/core';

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
  /** 串行队列的尾巴。**自己永不 reject**，否则一次失败会把此后每一轮都堵死。 */
  tail: Promise<unknown>;
  /** 全量那一轮的承诺。有值即"这个进程已经全量装过了"。 */
  full?: Promise<void>;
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
  return result.outcomes;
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
    await bootOnce(host, state);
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
    await bootOnce(host, state);
  });
  return state.full.then(() => Object.freeze([...state.experts]));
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
