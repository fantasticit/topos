/**
 * **一次运行的躯干**：开层 → 装 agent → 跑完 → 一定释放。
 *
 * 本文件只管**生命周期与顺序**，不管"装什么"——后者整块委给 `capabilitiesOf`。
 * 这条分工就是 `finally` 里那两行的价值所在：能力装配再怎么长、怎么改，
 * 释放路径都不会被淹在中间。
 *
 * 两个入口的关系是**一个委给另一个**，不是两份平行实现：
 * `createAgentRunBody`（一次性）现开工作区与会话，随后把运行层整个交给
 * `createTurnRunBody`（持续会话也走它）。两份装配必然漂移，而漂移的那一天，
 * "一次性模式与持续会话跑的是同一个 agent"就不再成立了。
 */
import { mkdir } from 'node:fs/promises';

import {
  applyKernelPluginRuntimeContexts,
  beginRun,
  createAgent,
  readSystemConfig,
} from '@topos/core';
import type { AgentConfig, InputResponder, PermissionResponder } from '@topos/core';
import { defaultWritableRootsFor } from '@topos/core/deploy';

import { capabilitiesOf } from './runtime-capabilities.js';
import { daemonRecordPathsOf, readDaemonHealth } from './daemon-records.js';
import { enabledPluginCapabilities } from './plugin-capabilities.js';
import { auxiliaryModelTransport } from './auxiliary-model-transport.js';
import { runtimeAssetsOf } from './runtime-assets.js';
import {
  DEFAULT_TURN_BUDGET,
  type AgentRunOptions,
  type TurnRunOptions,
} from './runtime-options.js';
import { openSession, openWorkspace } from './runtime-scopes.js';
import type { RunBody, RunChannel } from './serve.js';

/**
 * 把审批 / 提问接到**协议的应答通道**上。
 *
 * 这是 design D4 的落点：审批与提问经应答帧回传，而不是由运行时直接弹界面。
 * 装配在这里而不在 `serve.ts`，是因为只有这里认识 `@topos/core` 的应答方类型。
 *
 * **转出但不进 `commands/index.ts`**（因而不在包的公开面上）：审批那一路目前
 * 没有生产调用点——库不自带默认边界表，见下方 `createAgentRunBody` 的注释——
 * 而"应答串台时按取消处置"这条恰恰是最不能靠"反正也没人调"糊过去的规矩。
 * 没有一个直接的验收点，它就只能等到第一个部署方注入边界判定器那天才被检验。
 */
export function respondersOf(channel: RunChannel): {
  readonly permission: PermissionResponder;
  readonly ask: InputResponder;
} {
  return {
    permission: async (request) => {
      const payload = await channel.ask(request);
      // 应答类型对不上（串台）时按取消处置：一个串台的"同意"比没有审批更危险。
      return payload.type === 'permission'
        ? { type: 'permission', decision: payload.decision }
        : { type: 'permission', decision: 'cancelled' };
    },
    ask: async (request) => {
      const payload = await channel.ask(request);
      if (payload.type !== 'input') {
        return { outcome: 'cancelled' };
      }
      return {
        outcome: payload.outcome,
        ...(payload.value === undefined ? {} : { value: payload.value }),
        ...(payload.choiceId === undefined ? {} : { choiceId: payload.choiceId }),
        ...(payload.choiceIds === undefined ? {} : { choiceIds: payload.choiceIds }),
      };
    },
  };
}

/**
 * 装**一轮**运行：只开运行层，且一定释放它。
 *
 * 会话层与工作区层不归它管——持续会话把那两层跨轮持有，一次性模式由
 * `createAgentRunBody` 现开现关。这条分工就是"一个会话、多次运行"的落点：
 * 换一轮换的只有运行上下文，会话日志与工作区一动不动，于是第二轮的模型历史里
 * 自然看得见第一轮。
 *
 * **边界判定器由调用方给，本文件不造**：库不自带默认边界表（core 的 design D7），
 * 命令行同样不替部署方猜一张——猜出来的表要么把人淹在弹窗里，要么让人以为自己
 * 受保护。因此光跑 `topos run` 一次审批都不会遇到，这是一句如实的话，不是缺陷。
 *
 * 但**注入口必须存在**：没有它，审批这条链在本宿主上永远只能被替身验证，
 * 而审批是协议里最难事后修改的那一部分。
 */
export function createTurnRunBody(options: TurnRunOptions): RunBody {
  return async (channel: RunChannel) => {
    const run = beginRun(options.session, {
      runId: options.runId,
      signal: channel.signal,
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    options.observeRun?.('opened', run);
    const responders = respondersOf(channel);
    try {
      const scope = await options.pluginScopes?.open(run);
      const capabilities = await capabilitiesOf(run, options, responders.ask, channel.emit);
      const baseConfig: AgentConfig = {
        ...capabilities,
        modelName: options.modelName,
        events: channel.emit,
        deploymentMode: options.sandboxMode,
        /*
         * **整个用户主目录进可写集合**，与桌面宿主同一条决定（理由写在
         * `topos-host/src/run-driver.ts` 的 `runtimeAccessOf` 上）：只给工作区与
         * 临时区的话，`npm install` / pip / cargo 全部撞 `EPERM`，而那是最普通的
         * 开发任务。`.topos` 那几个落点由 `createToolSuite` 无条件挖成禁区，
         * 主目录之外仍在边界外——两个宿主在这件事上必须一致，不一致的那半边
         * 会长出"命令行里跑得通、桌面上跑不通"。判断因此在 `@topos/core/deploy`，
         * 这里只是读结论（Windows 上它如实返回空，见那边的理由）。
         */
        extraWritableRoots: defaultWritableRootsFor({
          platform: process.platform,
          homedir: options.session.workspace.process.homedir,
        }),
        requiredEnforcement: options.requiredEnforcement,
        permission: responders.permission,
        ask: responders.ask,
        maxTurns: options.maxTurns ?? DEFAULT_TURN_BUDGET,
        boundary: options.boundary,
        ...(options.now === undefined ? {} : { now: options.now }),
      };
      const enabled = enabledPluginCapabilities(
        options.pluginCapabilities ?? [],
        options.env ?? {},
      );
      const systemConfig = await readSystemConfig(run.session.workspace.process.docs);
      const disabledOwners = new Set(
        (options.pluginCapabilities ?? [])
          .filter(({ contribution }) => !enabled.has(contribution.id))
          .map(({ pluginId }) => pluginId),
      );
      const config = await applyKernelPluginRuntimeContexts(
        (options.pluginRuntimeContexts ?? []).filter(
          ({ pluginId }) => !disabledOwners.has(pluginId),
        ),
        run,
        baseConfig,
        {
          hostKind: 'cli',
          ...(scope === undefined ? {} : { scope, onDispose: scope.onDispose }),
          lifecycleId: options.lifecycleId ?? options.runId,
          modelProfiles: () => systemConfig.models,
          auxiliaryModelTransport,
          assets: () => runtimeAssetsOf(run.session.workspace, run.session.sessionId, options),
          capabilityEnabled: (id) => enabled.has(id),
          configuration: (namespace) => {
            if (namespace === 'environment') {
              return options.env ?? {};
            }
            const value = systemConfig.extensions?.[namespace];
            return typeof value === 'object' && value !== null && !Array.isArray(value)
              ? (value as Readonly<Record<string, unknown>>)
              : undefined;
          },
          fetch: globalThis.fetch,
          daemonHealth: () =>
            readDaemonHealth(daemonRecordPathsOf(run.session.workspace.process.home), {
              ...(options.now === undefined ? {} : { nowEpochMs: options.now() }),
            }),
        },
      );
      const agent = createAgent(run, config);
      const result = await agent.start({
        input: [{ type: 'user.message', text: options.prompt }],
      });
      return {
        status: result.status,
        usage: result.usage,
        ...(result.error === undefined ? {} : { error: result.error }),
      };
    } finally {
      // 谁开的谁关。**写在 finally 里**：异常路径才是最容易漏掉释放的那条。
      try {
        await options.pluginScopes?.release(run);
      } finally {
        run.dispose();
        options.observeRun?.('released', run);
      }
    }
  };
}

/**
 * 装一次**一次性**运行：现开工作区与会话，跑完一并关掉。
 *
 * 运行层的装配不在这里重写一遍，而是委给 `createTurnRunBody`——两份装配必然漂移，
 * 而漂移的那一天，"一次性模式与持续会话跑的是同一个 agent"就不再成立了。
 */
export function createAgentRunBody(options: AgentRunOptions): RunBody {
  return async (channel: RunChannel) => {
    const workspace = await openWorkspace(options.runtime, {
      userId: options.userId,
      workspaceId: options.workspaceId,
      createIfMissing: true,
      /*
       * **插件贡献的提示词目录在这一刻拼进去**：它们挂在工作区上，而这条路的工作区
       * 由本函数现开。漏了这一行的现象是**不响**——`pluginWiringOf` 照样声明了那批
       * 标志，于是模型收到的提示词里那几节永远不在，一个字都不报。
       */
      ...(options.pluginPromptDirs === undefined
        ? {}
        : { pluginPromptDirs: options.pluginPromptDirs }),
    });
    // **沙箱根必须先存在**，否则第一条 `Bash` 必然失败——而且是以一句指错方向的话
    // 失败：子进程以沙箱根为工作目录启动，目录不存在时 Node 报的是
    // `spawn /usr/bin/env ENOENT`，读起来像"这台机器没有 env 命令"。
    //
    // 实测（真端点、全新工作区）就是这个形态：`Write` / `Read` 一切正常（它们
    // 自己建父目录），第一条 `Bash` 直接 `launch-failed`，一次运行到此为止。
    // 目录此前只会在有谁往里写东西时被顺带建出来，于是"新工作区上先跑一条命令"
    // 这个再普通不过的顺序踩中了它。
    //
    // 补在宿主这一侧：`@topos/core` 的运行时不直接写 `AGENT_HOME`（它的 design D4），
    // 而沙箱根是**部署方**承诺给 agent 的那个目录。如实记在 README 的协议缺口一节。
    //
    // **建的是 `scope.root`，不是 `scope.paths.files`。** 两者只在没给自定义根时相同
    // （`createWorkspaceScope`）；`topos ws new` 落在 `~/topos/<id>`、桌面端用户挑的
    // 文件夹落在别处，两种都会登记进 `config.json`。补错目录的后果不是"少补了一个"，
    // 而是**建出一个没人用的 `<wsid>/files`，同时真正的沙箱根仍然不在盘上**——
    // 症状与完全不补一模一样，只是盘上多了个空目录误导人。
    await mkdir(workspace.scope.root, { recursive: true });
    const session = openSession(workspace, options.sessionId);
    try {
      return await createTurnRunBody({
        ...options,
        session,
        get pluginTools() {
          return options.pluginTools;
        },
        get pluginPromptFlags() {
          return options.pluginPromptFlags;
        },
        get pluginExperts() {
          return options.pluginExperts;
        },
        get pluginCapabilities() {
          return options.pluginCapabilities;
        },
        get pluginRuntimeContexts() {
          return options.pluginRuntimeContexts;
        },
        get pluginControlMethods() {
          return options.pluginControlMethods;
        },
      })(channel);
    } finally {
      try {
        await options.pluginScopes?.release(session);
      } finally {
        try {
          await options.pluginScopes?.release(workspace);
        } finally {
          session.dispose();
          workspace.dispose();
        }
      }
    }
  };
}
