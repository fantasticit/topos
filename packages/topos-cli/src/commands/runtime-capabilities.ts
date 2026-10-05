/**
 * **这一次运行到底能做什么**——把「这台机器 / 这个工作区此刻的事实」变成 `AgentConfig`。
 *
 * 与 `runtime-plugin-wiring.ts` 的分工是一条硬线：**本文件负责探测与读取**
 * （壳在哪、沙箱包不包得动、有哪些专家、有几份技能、模型资源有没有绑定），
 * 拼装留给那边。因此本文件里有 `await`、有 `process.platform`、有文件系统的间接读取，
 * 而那边一个都没有。
 *
 * 混在一处的代价不是行数：探测的结果**每台机器不同**，拼装的规则**每台机器相同**，
 * 两者放一起时，一条"少了件工具"的报告没法一眼判断该往哪边查。
 */
import { createOpenAITransport, isSandboxError, readSystemConfig } from '@topos/core';
import {
  createAuxiliaryModelBindingAccess,
  createPluginModelBindingAccess,
} from '@topos/plugin-node-api';
import type {
  AgentConfig,
  AgentEventSink,
  AuxiliaryModelTransportFactory,
  RunContext,
  UsageField,
  WorkspaceContext,
} from '@topos/core';
import {
  buildAgentProcessEnv,
  commandCapabilityOf,
  ensureDerivedWritableRootsByMode,
  type DerivedWritableRootsByMode,
  resolveAgentShell,
  type CommandBlocker,
} from '@topos/core/deploy';
import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

import { MEMORY_EMBEDDING_MODEL_SLOT } from '@topos/plugin-memory';
import {
  capturePluginContributionGenerationSnapshot,
  materializePluginRunContributions,
  materializePluginRunPlatformNeeds,
  type PluginContributionGenerationSnapshot,
} from '@topos/plugin-runtime';

import { ENV_KEYS, capabilityEnabled } from './config.js';
import { workspaceCatalogPromptProjection } from './runtime-scopes.js';
import { expertSuiteOf, teamSuiteOf } from './expert-team.js';
import type { TurnRunOptions } from './runtime-options.js';
import { pluginWiringOf, type CapabilityModelPorts } from './runtime-plugin-wiring.js';

/**
 * 本轮模型资源。**读一次模型档案，答多个独立问题。**
 *
 * 抽成一个函数而不是在调用点写三行，是因为**那份文档只该读一次**：读多次的话，
 * 三块能力可能落在同一轮装配里的不同快照上——而那种不一致没有任何一处会报错。
 *
 * 本宿主**没有能力块开关**（与桌面端不同，那边还多一道），因此这里唯一的判据就是
 * 「用户指派过模型档案没有」。
 */
async function modelPortsOf(
  workspace: WorkspaceContext,
  signal: AbortSignal,
  pluginBindingKeys: ReadonlySet<string>,
): Promise<CapabilityModelPorts> {
  const { models } = await readSystemConfig(workspace.process.docs);
  const transportFor: AuxiliaryModelTransportFactory = (profile, apiKey) =>
    createOpenAITransport({
      id: `openai-compatible\u0000${profile.baseUrl}`,
      baseUrl: profile.baseUrl,
      apiKey,
      auth: profile.auth,
      fillUsage: profile.fillUsage as readonly UsageField[],
    });
  const modelBindings = createPluginModelBindingAccess(models, pluginBindingKeys);
  const auxiliaryBindings = createAuxiliaryModelBindingAccess(
    models,
    transportFor,
    new Set([MEMORY_EMBEDDING_MODEL_SLOT.key]),
  );
  return {
    modelBindings,
    embedding: auxiliaryBindings.embedding(MEMORY_EMBEDDING_MODEL_SLOT.key, {
      signal,
    }),
  };
}

function activePluginModelBindingKeys(
  contributions: import('@topos/plugin-runtime').PluginContributionRegistry | undefined,
  enabledPluginIds: ReadonlySet<string> | undefined,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const plugin of contributions?.activePlugins() ?? []) {
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(plugin.id)) {
      continue;
    }
    for (const slot of contributions?.manifestOf(plugin)?.capability.modelSlots ?? []) {
      if (
        typeof slot === 'object' &&
        slot !== null &&
        'key' in slot &&
        typeof slot.key === 'string'
      ) {
        keys.add(slot.key);
      }
    }
  }
  return keys;
}

/**
 * 本次运行装哪些可选能力。
 *
 * **每一块都是显式开关，而命令行把它们默认拨开。** `@topos/core` 不给默认值是对的
 * （库不替部署方决定），但命令行就是那个部署方——不拨，后果没有任何现象：
 * 工具表里少几条、提示词里少几节，模型不报错，它只会如实告诉用户"我做不到"。
 *
 * 四块之间有依赖，且**依赖只在这里表达一次**：
 *
 *  - 流程要落成工作项子树，因此关掉工作项就一并关掉流程；
 *  - 子代理要一份专家来源（"以什么身份去干"的答案），工作区没有专家目录时它
 *    仍然装得上，只是 `subagent_start` 会以"没有这个专家"被拒——那是一句
 *    模型看得懂、也改得动的话，比整块不装强。
 *  - 团队**必须有一份真的定义**：`TOPOS_TEAM` 点名，且工作区里读得出来。
 *    不点名即单人会话（绝大多数会话的正常形态），点名了却找不到就**如实报错**，
 *    不静默退回单人——那会让用户以为自己在带队，而黑板上一个字都不会有。
 */
export async function capabilitiesOf(
  run: RunContext,
  options: TurnRunOptions,
  emit: AgentEventSink,
  enabledPluginIds?: ReadonlySet<string>,
  pluginGeneration?: PluginContributionGenerationSnapshot,
): Promise<{
  readonly config: Partial<AgentConfig>;
  readonly pluginGeneration: PluginContributionGenerationSnapshot;
}> {
  const env = options.env ?? {};
  const workspace = run.session.workspace;
  const snapshot =
    pluginGeneration ??
    capturePluginContributionGenerationSnapshot(options.pluginContributions, enabledPluginIds);
  const contributions = snapshot.registry;
  /*
   * **壳由宿主解析**（`topos-windows-runnable` D-W1），一次算好给下面两处用。
   *
   * 不传的后果在 Unix 上看不出来：`createBashTool` 的缺省 `/bin/bash` 就在那儿。
   * Windows 上那个文件不存在，第一次 Bash 调用即 `launch-failed` → `never-ran`
   * → 终止整轮。命令行与桌面必须用同一份解析，否则同一台机器上两个客户端对
   * 同一条命令的理解会分叉。
   */
  const shell = resolveAgentShell({ platform: process.platform, env });
  const agentEnv = buildAgentProcessEnv({ platform: process.platform, env });
  /*
   * **命令能力在会话开始前判**（`topos-windows-runnable` D-W5）。
   *
   * 桌面宿主早就接了这道门，命令行一直没接——于是同一台 Windows 上，桌面会说
   * 「去配这个」，命令行则是第一次调命令就 `never-ran` 终止整轮，且一句话都没有。
   * 独立评审点了这条：2.7 / 3.5 已经立了「两个宿主都接」的标准。
   *
   * **判定引 core，措辞在这里**：命令行要说的是「配这个环境变量」，与桌面那句
   * 「安装包本该带上它」不是同一句话。
   */
  const commands = commandCapabilityOf({
    sandboxUsable: sandboxUsableFor(run, options),
    shellFound: shell.found,
    confinable: options.sandboxMode !== 'danger-full-access',
  });
  if (!commands.enabled) {
    // **不装工具还不说话，等于把一次杀轮换成一次沉默。** 走与桌面同一个码
    // （`SANDBOX_REMEDY`），渲染层已经认得它。
    emit({
      type: 'notice',
      level: 'warn',
      code: 'SANDBOX_REMEDY',
      message: commandRemedyOf(commands.blocked, process.platform),
    });
  }
  /*
   * **专家来源与专家清单一起算，且只算一次**（`expertSuiteOf`）。
   *
   * 三个消费者：子代理拿来源、提示词那一节拿清单、团队拿它校验成员。分头算的后果
   * 是清单里有而取不到（模型照着清单派人，撞一句「没有这个专家」），或者团队校验
   * 用的名单少了插件带来的那些——两种都不响。
   */
  const experts = await expertSuiteOf(workspace, options.pluginExperts ?? []);
  const team = capabilityEnabled(env, ENV_KEYS.team)
    ? await teamSuiteOf(workspace, env, experts.source)
    : undefined;
  const platformNeeds = materializePluginRunPlatformNeeds(contributions, enabledPluginIds);
  const delegatedWritableRootsByMode = await derivedWritableRootsOf(workspace, platformNeeds);
  const pluginRun = await materializePluginRunContributions(
    contributions,
    {
      workspace,
      model: {
        ...(options.contextWindowTokens === undefined
          ? {}
          : { contextWindowTokens: options.contextWindowTokens }),
      },
      policy: { automaticModelHistoryRewrite: false },
      experts: experts.source,
      expertPackages: experts.packages,
      delegatedWritableRootsByMode,
    },
    enabledPluginIds,
  );
  const config: Partial<AgentConfig> = {
    extraTools: [],
    /*
     * **七个能力块插件的装配**：工具贡献 · 派生运行扩展 · 配置口袋 · 提示词标志与变量，
     * 四个键**一处产出**（理由见那个函数的文件注释）。
     */
    ...pluginWiringOf(
      workspace,
      team,
      // 配置口袋与提示词变量由同一次 run 贡献原子产出，不能分两条协议读取。
      pluginRun,
      options.pluginTools ?? [],
      /*
       * **三次外发都从共用的那份模型档案来**（`<home>/config.json` 的 `models.bindings`
       * 里，三个各自的键）。
       *
       * 与桌面端读的是同一个文件——模型档案那边开篇就写着「三端共读同一份」，
       * 各存一份的下场是同一台机器上要配两遍，而配出来的东西结构还不一样。
       * **绑定键从插件包引，不抄字面量**：抄错一个字的后果是那一块安静地不装。
       *
       * 生图插件从通用只读绑定资源解析自己的槽，并从 ToolExtensionContext 取得中止信号；
       * 命令行不再构造专用生图端口。识图与记忆端口仍待后续迁移。
       */
      await modelPortsOf(
        workspace,
        run.signal,
        activePluginModelBindingKeys(contributions, enabledPluginIds),
      ),
      /*
       * **插件的提示词标志**。它与那批插件的提示词目录同进同出，而目录已经在
       * `openWorkspace` 那一刻拼进 `promptDirs` 了——漏了这一行的现象不是"少一节
       * 提示词"，是 `UNKNOWN_FLAG` 把整份系统提示词打死。
       */
      options.pluginPromptFlags ?? {},
      /*
       * **派生运行（子代理 / 团队成员）的额外可写根。**
       *
       * 在这里算而不在 `pluginWiringOf` 里：那个函数是同步的纯拼装，而算这一份要
       * 读盘（两个落点必须先建出来，否则 Linux 的 bwrap 后端对不存在的 `--bind`
       * source 直接 `die()`，那一轮的每条命令都起不来）。
       */
      delegatedWritableRootsByMode,
      contributions,
      enabledPluginIds,
      workspaceCatalogPromptProjection(workspace),
    ),
    /*
     * **壳由宿主解析**（`topos-windows-runnable` D-W1）。
     *
     * 不传的后果在 Unix 上看不出来：`createBashTool` 的缺省 `/bin/bash` 就在那儿。
     * Windows 上那个文件不存在，第一次 Bash 调用即 `launch-failed` → `never-ran`
     * → 终止整轮。命令行与桌面必须用同一份解析，否则同一台机器上两个客户端对
     * 同一条命令的理解会分叉。
     */
    shell: shell.argv,
    // 方言跟着解析出来的壳走（D-W1）：工具名必须和它实际讲的语言一致。
    shellDialect: shell.dialect,
    bashTool: commands.enabled,
    /*
     * **受限进程的环境表**（`topos-sandbox-consent` A7）：整份宿主环境**减去**名字
     * 像凭证的键与自家 `TOPOS_*` 前缀，我们算得出来的那几个键再覆盖上去。
     *
     * 此前是反过来的白名单，于是 `PATH` 要自己探回来、`PATHEXT` 一漏掉 Windows 上
     * 的 `npm` / `jest` 就按裸名解析不到。擦除式没有这个失败模式：默认全给，
     * 只减去说得清为什么要减的那些。**凭证仍然一个都不下发**（`topos-sandbox` D10）
     * ——命令行的唯一配置入口就是 `TOPOS_MODEL_API_KEY`，它真的躺在宿主环境里。
     */
    env: agentEnv,
  };
  return Object.freeze({ config, pluginGeneration: snapshot });
}

/**
 * 本机沙箱接缝能不能包出一条受限命令行。
 *
 * **只调 `confine`，不起任何进程**：它是纯函数，返回 argv 或抛错。只认
 * `SANDBOX_UNAVAILABLE` 这一种——`INVALID_WORKSPACE_ROOT`（工作区路径含引号）与
 * `INVALID_WRITABLE_ROOT`（本机没临时区）都是别的毛病，把它们读成"没有沙箱"
 * 会让用户拿到一句指向无关处的补救。
 */
function sandboxUsableFor(run: RunContext, options: TurnRunOptions): boolean {
  try {
    run.session.workspace.process.sandbox.confine(['topos-sandbox-probe'], {
      mode: 'read-only',
      workspaceRoot: run.session.workspace.scope.root,
    });
    return true;
  } catch (error) {
    void options;
    return !isSandboxError(error, 'SANDBOX_UNAVAILABLE');
  }
}

/**
 * **「此刻还能做什么」那一句。**
 *
 * 抽成常量是为了让用例守得住**它在不在**，而不是守它写的是哪几个字
 * （`rules/user-facing-copy.md` 末段：不许用断言文案来守措辞）。少了这一句，
 * 用户读到的是一句纯粹的坏消息，会以为整个运行时都用不了了——而实际上除命令之外
 * 一切照旧。
 */
export const COMMAND_STILL_AVAILABLE = '读写文件与检索不受影响。';

/**
 * **这次按沙箱权限档位交给派生运行的额外可写根**，绝对路径，且目录已建好。
 *
 * 两部分，缺一不可，**与桌面宿主的 `ensureDerivedWritableRootsByMode` 逐条同构**：
 *
 *  1. **启用 owner 声明的工作区落点**——由 plugin-runtime 统一做可移植相对路径校验、
 *     归一化与去重，组合根只负责创建并解析为绝对路径。
 *  2. **这台机器上父运行本来就开着的那些**（非 Windows 上是 `$HOME`）。少了它，一个
 *     `workspace-write` 的子代理跑 `npm install` 会当场 `EPERM`（`~/.npm` 写不了），
 *     正是 `defaultWritableRootsFor` 上记着的那个故障。
 *
 * 第 1 部分进入两档；第 2 部分只进入工作区写入档。派生运行不继承父代理那一份，
 * 而是按自身沙箱模式选择组合根显式算出的档位。
 *
 * **没有 runnable owner 声明需求就返回 `undefined`**：这个函数会建目录，目录的出现
 * 必须能追溯到最终插件目录里的通用资源声明，不能由组合根猜测某个领域开关。
 *
 * 给 `undefined` 而不是空表，理由只有一条：**与桌面宿主同一个形状**。不是因为下游
 * 分得开——`resolveSandboxPolicy` 对入参 `undefined` 与 `[]` 产出的策略对象逐字节相同
 * （`policy.ts` 里那句"空表与不声明不是一回事"说的是它的**输出**，不是入参）。
 */
async function derivedWritableRootsOf(
  workspace: WorkspaceContext,
  platformNeeds: {
    readonly required: boolean;
    readonly landingDirnames: readonly string[];
  },
): Promise<DerivedWritableRootsByMode | undefined> {
  if (!platformNeeds.required) {
    return undefined;
  }
  return ensureDerivedWritableRootsByMode({
    workspaceRoot: workspace.scope.root,
    homedir: workspace.process.homedir,
    platform: process.platform,
    landingDirnames: platformNeeds.landingDirnames,
  });
}

/**
 * 命令能力不可用时，命令行这一侧该说的话。**与桌面那句不同**，见调用点。
 *
 * 措辞按 `rules/user-facing-copy.md`：术语表里「本机没有」明令改成「尚未安装 /
 * 当前不可用」，「跑不了命令」是口语。这几个字此前是规则文件自己拿来举例的两个
 * CLI 反例之一——同一道闸桌面端早就改了，命令行没有。
 */
export function commandRemedyOf(blocked: readonly CommandBlocker[], platform: string): string {
  const said = blocked.map((blocker) => {
    if (blocker === 'shell') {
      return `找不到可用的命令解释器。请用 ${ENV_KEYS.shell} 指向一个可执行文件的**绝对路径**。`;
    }
    return platform === 'win32'
      ? `当前没有可用的沙箱：Windows 需要受限令牌启动器，其路径由 ${WINDOWS_CONFINE_ENV} 指定，` +
          `也可随包安装对应的可选依赖。在此之前无法执行命令，${COMMAND_STILL_AVAILABLE}`
      : `当前没有可用的沙箱后端，无法执行命令；运行 \`topos doctor\` 可查看各项探测的结论。${COMMAND_STILL_AVAILABLE}`;
  });
  return said.join('\n\n');
}
