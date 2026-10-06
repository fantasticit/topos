/**
 * 缺省的运行接入点：**同进程，但仍然走完整编解码**（design D1）。
 *
 * 客户端与服务端之间唯一的通道是 `WireLine`（字符串），因此"帧结构对不对"
 * 在这里就会露馅，而不是等接了远程传输才发现。这不是形式主义：
 * `undefined` 字段在 JSON 里会消失、未知类型该不该走逃生舱、版本不匹配该不该拒收——
 * 这几件事只有解码器说了算，而直传函数调用一件都碰不到。
 */
import { settleCleanup } from '@topos/core';
import type { BoundaryGuard, ModelTransport, PluginTrustPrompt, ProcessContext } from '@topos/core';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import { createInProcessTransportPair } from '../transport/inproc.js';

import type { ConnectSpec, RunConnection, RunConnector } from './run.js';
import {
  bootCliKernelPlugins,
  createAgentRunBody,
  endpointTransport,
  openProcess,
} from './runtime.js';
import { serveRun } from './serve.js';
import { closeCliPluginDataScopes } from './plugin-data-scopes.js';
import { assertModelSettings, loadSettings, resolveHome, type BootstrapDeps } from './settings.js';
import type { CliPluginGeneration } from './plugin-generation.js';
import { captureCliPluginGeneration } from './plugin-generation.js';
import { enabledCliPluginIds } from './plugin-enabled-policy.js';

export interface InProcessConnectorDeps {
  /** 覆盖端点传输层。**测试注入的就是它**。 */
  readonly modelTransport?: ModelTransport | undefined;
  readonly now?: (() => number) | undefined;
  /** 用户主目录。引导文件住在它下面；**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string | undefined;
  /**
   * 边界判定器。**缺省没有**——于是缺省不产生任何权限审批。
   *
   * 这不是遗漏，是 core 的 design D7 一路传下来的取舍：库不自带默认边界表，
   * 命令行也不替部署方猜一张。自带一份的两种下场都真实存在——要么把所有部署
   * 淹在弹窗里，要么让所有部署以为自己受保护。
   *
   * 但**必须有这个注入口**：没有它，审批这条链在本宿主上就永远不可能被真的走一遍，
   * 而审批恰恰是协议里最难事后修改的那部分（改它要同时动应答帧、裁决枚举、
   * 每个宿主的按键处理）。嵌入本包的部署方在这里给出自己的边界表；
   * 光跑 `topos run` 的用户仍然一次审批都不会遇到。
   */
  readonly boundary?: BoundaryGuard | undefined;
  /**
   * 内核级插件的确认通道。**测试注入的就是它**；生产在标准输入是终端时接一条
   * 真的终端问答（见下），不是终端就一条都不给——**没有人可问，就没有人点过头**。
   *
   * 它刻意不是 agent 的 `ask`：那条通道此刻还不存在（要等运行的应答通道建起来），
   * 而且这道闸防的正是模型自己。
   */
  readonly pluginTrust?: PluginTrustPrompt | undefined;
  /** 插件加载留痕的去处。缺省写标准错误；**测试注入的就是它**。 */
  readonly onPluginNotice?: ((line: string) => void) | undefined;
  /** 统一插件运行时已经激活并登记的贡献。 */
  readonly pluginContributions?: PluginContributionRegistry | undefined;
  /** 进程入口已经固定的 generation；生产路径必须优先复用。 */
  readonly pluginGeneration?: CliPluginGeneration | undefined;
}

async function finalizeConnectorRuntime<T>(
  operation: Promise<T>,
  runtime: ProcessContext,
): Promise<T> {
  const cleanup = [() => closeCliPluginDataScopes(runtime), () => runtime.dispose()];
  let result: T;
  try {
    result = await operation;
  } catch (primary) {
    await settleCleanup(cleanup, { message: 'CLI 连接器运行与收场失败。', primary });
    throw primary;
  }
  await settleCleanup(cleanup, { message: 'CLI 连接器收场失败。' });
  return result;
}

export function createInProcessConnector(deps: InProcessConnectorDeps = {}): RunConnector {
  return async (spec: ConnectSpec): Promise<RunConnection> => {
    // **本次运行的那一个**优先：命令层已经解析过数据根，这里再解析一遍只会分叉。
    const bootstrap: BootstrapDeps = { homedir: spec.homedir ?? deps.homedir };
    // **设置要在开进程之前读到**，而读设置本身需要一个 `DocStore`——于是这里
    // 先开一次只用来读、随即关掉。传输层必须在 `openProcess` 那一刻就位
    // （模型端点是进程级接缝），所以两步没法合成一步。开销是一次对象装配。
    const config = await loadSettings(spec.env, bootstrap);
    assertModelSettings(config);
    const transport =
      deps.modelTransport ??
      (config.endpoint === undefined
        ? undefined
        : endpointTransport(config.endpoint, config.fillUsage));
    const runtime = openProcess({
      home: resolveHome(spec.env, bootstrap),
      env: spec.env,
      ...(transport === undefined ? {} : { modelTransport: transport }),
    });
    const pluginGeneration =
      deps.pluginGeneration ??
      captureCliPluginGeneration(
        deps.pluginContributions,
        enabledCliPluginIds(deps.pluginContributions, spec.env),
      );
    /*
     * **内核级插件在造 agent 之前装**（它注册的工具要先在，模型才看得见），
     * 也在任何界面挂起之前问（`run.ts` 的一次性路径里，`connect` 早于 `mount`）——
     * 一条终端问答与 ink 抢同一个屏幕是查起来最费劲的那类现象。
     */
    const plugins = await bootCliKernelPlugins(runtime, {
      ...(deps.pluginTrust === undefined ? {} : { confirm: deps.pluginTrust }),
      ...(deps.onPluginNotice === undefined ? {} : { onNotice: deps.onPluginNotice }),
    });
    const workspaceId = config.workspaceId;
    // 运行索引**不再由本包登记**：`@topos/core` 已经把它接了过去，
    // 由组合根在 `createAgent(...).start()` 的第一行写进 `AGENT_HOME` 的 `runs/`。
    // 这正是当初报「每个宿主都要重做一遍」时希望发生的事——理由与登记时机
    // （起跑的第一步，崩了也导得出现场）一字未变，只是换了个负责的人。
    const pair = createInProcessTransportPair();

    const finished = finalizeConnectorRuntime(
      serveRun({
        server: pair.server,
        runId: spec.runId,
        ...(deps.now === undefined ? {} : { now: deps.now }),
        body: createAgentRunBody({
          runtime,
          userId: config.userId,
          workspaceId,
          sessionId: spec.sessionId,
          runId: spec.runId,
          modelName: config.endpoint?.model ?? '',
          ...(config.contextWindow === undefined
            ? {}
            : { contextWindowTokens: config.contextWindow }),
          ...config.chatModelDefaults,
          prompt: spec.prompt,
          sandboxMode: config.sandboxMode,
          requiredEnforcement: config.requiredEnforcement,
          unattended: spec.unattended ?? false,
          maxTurns: spec.maxTurns,
          // 可选能力的开关从环境表读，因此它必须一路穿到组合根。
          env: spec.env,
          pluginTools: plugins.tools,
          // 专家那一半与工具一起递：只递工具的话，插件页上有它、模型手上没有。
          pluginExperts: plugins.experts,
          /*
           * 提示词那两样**必须一起递**：目录进 `promptDirs`、标志进
           * `promptContext.flags`。只递目录的话，那几节的 `when: plugin.<id>` 引用了
           * 一个未声明的标志，`UNKNOWN_FLAG` 把整份系统提示词打死；只递标志的话，
           * 那几节永远不在而且不响。
           */
          pluginPromptFlags: plugins.promptFlags,
          pluginPromptDirs: plugins.promptDirectories,
          ...(deps.pluginContributions === undefined
            ? {}
            : { pluginContributions: deps.pluginContributions }),
          pluginGeneration,
          ...(deps.now === undefined ? {} : { now: deps.now }),
          ...(deps.boundary === undefined ? {} : { boundary: deps.boundary }),
        }),
      }),
      runtime,
    );

    return { client: pair.client, finished };
  };
}

/**
 * 用一个现成的运行体接一次运行。
 *
 * 存在的理由是**可测**：脚本化的运行体让"审批三态怎么回传""退出码怎么算"
 * 这类问题不必先起一个真的模型端点。生产路径走 `createInProcessConnector`。
 *
 * **不进 `commands/index.ts`，因而不在包的转出面上**：它是测试替身，
 * 而且没有给出转出面上还没有的能力——身子就是 `createInProcessTransportPair()`
 * 加 `serveRun()`，两者都已转出。宿主要脚本化一次运行，自己拼一个即可，
 * 不必让我们为一个只有测试在用的形状承担破坏性变更的代价。
 */
export function createScriptedConnector(
  body: Parameters<typeof serveRun>[0]['body'],
  now?: () => number,
): RunConnector {
  return async (spec: ConnectSpec): Promise<RunConnection> => {
    const pair = createInProcessTransportPair();
    const finished = serveRun({
      server: pair.server,
      runId: spec.runId,
      ...(now === undefined ? {} : { now }),
      body,
    });
    return { client: pair.client, finished };
  };
}
