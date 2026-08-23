/**
 * 与 `@topos/core` 的装配点（**本包唯一一处**）。
 *
 * 其余命令拿到的都是已经装好的东西：一个 `ProcessContext`、一个 `RunBody`。
 * 集中一处不是洁癖——`createProcessContext` 一旦散落在各命令里，
 * 「这次跑的到底是哪套沙箱策略」就得逐个命令去读，而那正是安全配置最不该有的形态。
 *
 * 本文件因此是全包唯一 import `@topos/core`（运行时入口，而非 `/protocol`）的地方。
 */
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import {
  beginRun,
  bootKernelPlugins,
  createAgent,
  createKernelPluginRegistry,
  createOpenAITransport,
  createProcessContext,
  isSandboxError,
  createTextExcerptProvider,
  openSessionContext,
  openWorkspaceContext,
  imageDescriberFor,
  imageGeneratorFor,
  readSystemConfig,
  USER_SKILLS_DIRNAME,
} from '@topos/core';
import type {
  AgentConfig,
  AgentEventSink,
  BoundaryGuard,
  InputResponder,
  KernelPluginExpertContribution,
  ModelTransport,
  PermissionResponder,
  GeneratedImageBytes,
  ImageDescribeCall,
  ImageGenerateCall,
  PluginTrustPrompt,
  ProcessContext,
  RunContext,
  ToolExtension,
  SandboxEnforcement,
  SandboxMode,
  SessionContext,
  UsageField,
  WorkspaceContext,
} from '@topos/core';

import { WORKFLOW_PROMPT_FLAG, workflowToolExtension } from '@topos/plugin-workflow';
import { createNodeWorkflowSource, workflowPromptDir } from '@topos/plugin-workflow/node';
import {
  APPROVAL_PROMPT_FLAG,
  WORK_CONFIG_KEY,
  WORK_PROMPT_FLAG,
  workAgentExtension,
  workPromptDir,
  workToolExtension,
  type WorkConfig,
} from '@topos/plugin-work';
import {
  SUBAGENT_CONFIG_KEY,
  subagentAgentExtension,
  subagentPromptDir,
  subagentPromptFlags,
  subagentPromptVars,
} from '@topos/plugin-subagent';
import {
  TEAM_CONFIG_KEY,
  teamAgentExtension,
  teamPromptDir,
  teamPromptFlags,
  teamPromptVarsOf,
  teamToolExtension,
  teamWorkContribution,
  type TeamRuntimeConfig,
} from '@topos/plugin-team';
import {
  MEMORY_CONFIG_KEY,
  MEMORY_PROMPT_FLAG,
  memoryPromptDir,
  memoryToolExtension,
} from '@topos/plugin-memory';
import {
  CONTEXT_CONFIG_KEY,
  CONTEXT_PROMPT_FLAG,
  blobReadToolExtension,
  contextPromptDir,
} from '@topos/plugin-context';
import {
  ARTIFACT_CONFIG_KEY,
  artifactPromptDir,
  artifactPromptFlags,
  artifactToolExtension,
} from '@topos/plugin-artifact';
import {
  SKILL_CONFIG_KEY,
  createSkillInstallTool,
  skillPromptDir,
  skillPromptFlags,
  skillPromptVars,
  skillToolExtension,
  workspaceSkillSource,
} from '@topos/plugin-skill';
import {
  IMAGE_GENERATION_CONFIG_KEY,
  IMAGE_GENERATION_MODEL_SLOT,
  imageGenerationToolExtension,
} from '@topos/plugin-image-generation';
import {
  IMAGE_UNDERSTANDING_CONFIG_KEY,
  IMAGE_UNDERSTANDING_MODEL_SLOT,
  imageUnderstandingToolExtension,
} from '@topos/plugin-image-understanding';

import {
  buildAgentProcessEnv,
  commandCapabilityOf,
  defaultWritableRootsFor,
  resolveAgentShell,
  type CommandBlocker,
} from '@topos/core/deploy';
import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

import {
  ENV_KEYS,
  capabilityEnabled,
  contextWindowOf,
  type EnvTable,
  type ModelEndpointConfig,
} from './config.js';
import { expertSuiteOf, teamSuiteOf, type ExpertSuite } from './expert-team.js';
import { createTerminalPluginTrust, pluginNoticeLine } from './plugin-trust.js';
import type { RunBody, RunChannel } from './serve.js';

export interface ProcessOptions {
  readonly home: string | undefined;
  /**
   * 用户主目录（`~`）。**注入了就必须一路传到底**。
   *
   * 少了这一层，`home` 没给时数据根会落到 `os.homedir()/.topos`——开发者真实的
   * 家目录。一次独立审查在跑探针时真的在审查者机器上建出了工作区并改了那份
   * `config.json`；`ws.ts` 的注释说这事踩过两次，那是第三次。
   */
  readonly homedir?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** 覆盖端点传输层。**测试注入的就是它**，生产走 `endpointTransport`。 */
  readonly modelTransport?: ModelTransport | undefined;
}

/**
 * 造一个进程上下文。端点缺席不影响装配——只有真要跑模型时才会被拒。
 *
 * **预览提供方由宿主接，而不是由 `@topos/core` 自带。** 核心提供了文本摘录的实现
 * （取前若干行，不需要格式知识），但它不替部署方装上：摘录会为每次发布把内容
 * 整个读一遍，那笔开销该由宿主决定要不要花。命令行决定花——它换来的是
 * `topos artifact show` 里那几行摘录，以及运行过程中产出卡片上的第一眼判断。
 *
 * 认识具体格式的提供方（PDF 页数、图片缩略图）一个都不在这里：那些要拖依赖，
 * 而依赖白名单只允许终端渲染库。要接就由部署方实现 `PreviewProvider` 传进来。
 */
export function openProcess(options: ProcessOptions): ProcessContext {
  return createProcessContext({
    home: options.home,
    ...(options.homedir === undefined ? {} : { homedir: options.homedir }),
    previewProviders: [createTextExcerptProvider()],
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.modelTransport === undefined ? {} : { transport: options.modelTransport }),
  });
}

/**
 * 装一个说 OpenAI 方言的传输层。
 *
 * `fillUsage` 必须一路传下来，**不能在这里给个方便的默认值**：允许补零的字段是
 * 一句关于具体端点的判断（`@topos/core` 的 `normalizeTransportUsage` 拒绝静默补零，
 * 理由是「端点不支持缓存」与「这次没命中缓存」在数据上必须分得开）。命令行是宿主，
 * 它能做的是把这句话的**发声位置**摆出来（`TOPOS_MODEL_FILL_USAGE`），
 * 而不是替用户发。
 */
export function endpointTransport(
  endpoint: ModelEndpointConfig,
  fillUsage: readonly UsageField[],
): ModelTransport {
  return createOpenAITransport({
    baseUrl: endpoint.baseUrl,
    apiKey: endpoint.apiKey,
    fillUsage,
  });
}

export interface WorkspaceOptions {
  readonly userId: string;
  readonly workspaceId: string;
  /** 不存在时是否创建。`ws new` 给 `true`，其余命令一律 `false`。 */
  readonly createIfMissing: boolean;
  /** 沙箱根。**新建时由 `ws new` 算出 `~/topos/<id>` 传进来**，其余命令不给。 */
  readonly root?: string | undefined;
}

export function openWorkspace(
  runtime: ProcessContext,
  options: WorkspaceOptions,
): Promise<WorkspaceContext> {
  return openWorkspaceContext(runtime, {
    userId: options.userId,
    workspaceId: options.workspaceId,
    createIfMissing: options.createIfMissing,
    /*
     * **三个插件各自那一节提示词跟着自己的包走**，核心的 `prompts/` 里已经没有它们了。
     *
     * 无条件加，**开关只在标志那一侧**（`capabilitiesOf` 里的 `promptContext.flags`）：
     * 目录加了而标志没声明，`assemblePrompt` 会对 `when: …` 抛 `UNKNOWN_FLAG`，
     * 整份系统提示词当场装不出来。两者因此必须同进同出——而"同进"最省事的写法就是
     * 目录永远在、标志按能力开关取值。
     *
     * **一律用各包导出的 `xPromptDir()`，不要自己拼 `{ dir }`**：那个函数带着
     * `origin: { kind: 'plugin' }`，而缺了它就按核心来源算，区间从 [50, 89] 松成
     * [0, 99]——插件的节于是能插到安全约束节之前，且没有任何一处报错。
     */
    promptDirs: [
      workPromptDir(),
      workflowPromptDir(),
      subagentPromptDir(),
      teamPromptDir(),
      memoryPromptDir(),
      contextPromptDir(),
      artifactPromptDir(),
      skillPromptDir(),
      /*
       * **图像那两块刻意不在这张表上，那不是漏了。** 两个包一节提示词都不贡献：
       * 它们从前那两节逐句都是 `image_describe` / `image_generate` 自己描述的同义
       * 复述，而系统提示词与工具描述每一轮都发，写两遍就付两遍钱。判据与守它的用例
       * 在两个包各自的 `test/no-prompt-section.test.ts`（**两份，各守各的**）。
       */
    ],
    ...(options.root === undefined ? {} : { root: options.root }),
  });
}

/**
 * 图像那两块各自的外发。**读一次模型档案，答两个独立的问题。**
 *
 * 抽成一个函数而不是在调用点写两行，是因为**那份文档只该读一次**：读两次的话，
 * 两块能力可能落在同一轮装配里的两份不同快照上——而那种不一致没有任何一处会报错。
 *
 * 本宿主**没有能力块开关**（与桌面端不同，那边还多一道），因此这里唯一的判据就是
 * 「用户指派过模型档案没有」。
 */
async function imagePortsOf(workspace: WorkspaceContext, signal: AbortSignal) {
  const { models } = await readSystemConfig(workspace.process.docs);
  return {
    describe: imageDescriberFor(models, IMAGE_UNDERSTANDING_MODEL_SLOT.key, { signal }),
    generate: imageGeneratorFor(models, IMAGE_GENERATION_MODEL_SLOT.key, { signal }),
  };
}

/** 开一个会话上下文。持续会话把它**跨轮持有**，一次性模式开完就关。 */
export function openSession(workspace: WorkspaceContext, sessionId: string): SessionContext {
  return openSessionContext(workspace, { sessionId });
}

export interface KernelPluginBootDeps {
  /**
   * 当场确认的通道。**不给就一个都不加载**（拒绝是默认）。
   *
   * 它不是 agent 的 `ask`：加载发生在运行的应答通道存在之前，而且这道闸防的
   * 正是模型自己。命令行的那一份见 `plugin-trust.ts`。
   */
  readonly confirm?: PluginTrustPrompt | undefined;
  /** 逐条留痕的去处。缺省写标准错误——**加载成功的那条也要出现**。 */
  readonly onNotice?: ((line: string) => void) | undefined;
  /**
   * 标准输入是不是终端。缺省取 `process.stdin.isTTY`。
   *
   * 它决定的是"有没有人可问"：管道对面按不了 y，那里就一条确认通道都不该有。
   */
  readonly isTty?: boolean | undefined;
}

/**
 * 一个进程装起来的插件**贡献了什么**。
 *
 * 两样分开列而不是一个"随便什么都行"的口袋：装配那一侧要把它们分别接到两个完全
 * 不同的键上，而漏接一样的现象是**不响**——插件页上它好好的，模型手上没有。
 */
export interface CliKernelPluginContributions {
  readonly tools: readonly ToolExtension[];
  readonly experts: readonly KernelPluginExpertContribution[];
}

/**
 * 把这台机器上装着的**内核级插件**装进本进程，交出它们贡献的工具与专家。
 *
 * ## 为什么是"按进程一次"
 *
 * `import()` 的模块表按 URL 缓存，而 `activate` 里那些注册（模型可见事件、拦截器）
 * 大多**重名即抛**。调第二次的现象是所有插件集体 `PLUGIN_LOAD_FAILED`，
 * 而它们其实都好好的。因此调用点只有两处：一次性运行的接入点与持续会话的开场，
 * 两者在一个进程里只会走到一个。
 *
 * ## 为什么在开进程之后、造 agent 之前
 *
 * 插件注册的工具与提示词段要先在，模型才看得见；而账本落在 `AGENT_HOME` 里，
 * 得先有一个解析好的数据根。这两句话把它夹在了这个位置上。
 *
 * **一个插件炸了不牵连别人，也不拦着宿主起来**：与 `plugin-tools.ts` 的 fail-closed
 * 不冲突——"能不能信任它"上不确定即拒绝（那一道在 core 的授信闸里），
 * "它自己坏没坏"不该让整台机器起不来。
 */
export async function bootCliKernelPlugins(
  runtime: ProcessContext,
  deps: KernelPluginBootDeps = {},
): Promise<CliKernelPluginContributions> {
  /*
   * **确认通道只有一条真的**：注入了就用注入的（测试与嵌入方），没注入就看标准
   * 输入是不是终端。不是终端时**一条都不给**——管道对面按不了 y，而"不确定时
   * 按拒绝办"在这里不是保守，是唯一正确的默认。
   */
  const terminal =
    deps.confirm === undefined && (deps.isTty ?? process.stdin.isTTY === true)
      ? createTerminalPluginTrust({ input: process.stdin, output: process.stderr })
      : undefined;
  const confirm = deps.confirm ?? terminal?.confirm;
  const registry = createKernelPluginRegistry();
  const say = deps.onNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  try {
    await bootKernelPlugins({
      layout: runtime.layout,
      registry,
      // **按包绑一份注册面**：收下来的专家要记在贡献者名下，撞车时才说得出该删哪个。
      registryFor: (pluginId) => registry.forPlugin(pluginId),
      ...(confirm === undefined ? {} : { confirm }),
      onNotice: (notice) => say(pluginNoticeLine(notice)),
    });
  } finally {
    // 问完就把标准输入还回去：挂着 readline 不放，后面那个常驻输入框收不到按键。
    terminal?.close();
  }
  /*
   * **随仓预制的那批专家包不在这里收**，尽管它们也贡献专家。
   *
   * 本函数的返回值回答的是「插件贡献了什么」，而那句话有一条用例逐字钉着（没人点头
   * 时它必须**整个是空的**——"只查一样的话，另一条路可以绕开这道闸而没人发现"）。
   * 把一批与授信无关的东西混进同一个数组，等于让那条门禁再也断不出真假。
   * 预制的那批在 `expertSuiteOf` 里叠进来（那里才是"这一次面对哪批专家"的答案）。
   */
  return { tools: registry.toolExtensions, experts: registry.expertSources };
}

/**
 * 本进程的运行时实例标识。
 *
 * 孤儿作业回收靠它分辨「别的实例正握着这条作业」与「上一个实例死了没来得及收场」，
 * 而猜错的代价是杀掉正在干的活。**每进程一个、绝不复用**：拿 pid 会在系统回收
 * pid 之后指向另一个进程，那正是最难查的一类误杀。
 */
const LIFECYCLE_ID = randomUUID();

/** 运行层生命周期的两个时刻。**释放那一刻要能被看见**，否则漏掉释放不会有人发现。 */
export type RunPhase = 'opened' | 'released';

export interface TurnRunOptions {
  /** 本轮挂在哪个会话上。**由调用方持有**——持续会话里它跨轮复用。 */
  readonly session: SessionContext;
  readonly runId: string;
  readonly modelName: string;
  readonly prompt: string;
  readonly sandboxMode: SandboxMode;
  readonly requiredEnforcement: SandboxEnforcement;
  readonly maxTurns?: number | undefined;
  /**
   * 边界判定器。**不给即这次运行不产生任何权限审批**（core 的 design D7）。
   *
   * 它必须从这里穿下去，而不是在本文件里就地造一张表：边界的定义是部署方的事。
   */
  readonly boundary?: BoundaryGuard | undefined;
  /**
   * 时钟。传下去是为了让**运行索引里的起跑时刻**也归它管——
   * 不传，`beginRun` 取真实 `Date.now()`，于是注入了时钟的调用方会发现
   * 自己控制得了运行标识却控制不了索引里的时刻，那种半确定最难查。
   */
  readonly now?: (() => number) | undefined;
  /**
   * 运行上下文的生命周期观察口。
   *
   * 它存在的理由是**没有别的地方看得见**：core 的组合根刻意让上层不持有下层，
   * 于是"忘了释放运行上下文"不会让任何集合变大，只会在长会话里留下一串悬着的
   * 中止监听器。开与释放各报一次，调用方据此记账（见 `repl/types.ts` 的 `ReplLedger`）。
   */
  readonly observeRun?: ((phase: RunPhase, run: RunContext) => void) | undefined;
  /**
   * 环境表。**可选能力的开关从这里读**——不给即全部按缺省（全开）。
   *
   * 它必须穿到这一层：装哪些能力是一句关于本次部署的话，而组合根是唯一
   * 把这句话变成 `AgentConfig` 的地方。
   */
  readonly env?: EnvTable | undefined;
  /** 运行时实例标识。**测试注入的就是它**，生产用本进程那一个。 */
  readonly lifecycleId?: string | undefined;
  /**
   * 这个进程装起来的**内核级插件**贡献的工具（`bootCliKernelPlugins` 的返回值）。
   *
   * **按进程装一次，按运行递一次**：加载与 `activate` 发生在开进程之后、造 agent
   * 之前（它注册的工具要先在，模型才看得见），而工具贡献本身要在**装配之后**
   * 才求值——那时才拿得到这次运行的 `RunContext`。
   *
   * 不给即这个进程没装任何内核插件。**这不是缺省形态**，是"这台机器上没有插件"
   * 或"没人点过头"——两者在这里的结果一样，理由在留痕里各自说得清。
   */
  readonly pluginTools?: readonly ToolExtension[] | undefined;
  /**
   * 同一批插件贡献的**专家来源**（`bootCliKernelPlugins` 的返回值的另一半）。
   *
   * 与工具分成两个字段而不是一个"插件贡献"对象：它们进的是 `AgentConfig` 上完全
   * 不同的两处（工具进 `toolExtensions`，专家进子代理配置与那一节提示词的变量），
   * 合成一个只会让漏接其中一样看起来像接上了。
   *
   * 不给即这个进程没有任何插件贡献专家。
   */
  readonly pluginExperts?: readonly KernelPluginExpertContribution[] | undefined;
}

export interface AgentRunOptions extends Omit<TurnRunOptions, 'session'> {
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
}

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
      };
    },
  };
}

/**
 * 本宿主的缺省轮数预算。
 *
 * `@topos/core` 的 `DEFAULT_MAX_TURNS` 是 20——那是**库的**保守缺省，不该动它：
 * 任何嵌入方都继承它，而库不知道自己被装在什么场景里。但一步 = 一次模型请求
 * 加上它发起的工具调用，二十步跑不完一件真活：读几个文件、拆几个工作项、
 * 派一个子代理再收回结论，二十步就到顶了，随后运行以「达到最大轮数」终止——
 * **未完成的工作停在原地，而那不表示做完了**。
 *
 * 「这次部署愿意烧多少轮」是部署决定，与沙箱模式、`fillUsage` 同一条规矩：
 * 库不替部署方选，命令行就是那个部署方。取一个大到不挡路的数，
 * 真正的刹车交给另外两处——失败预算（重复走同一条死路会先被拦下）与用户自己的
 * Ctrl+C。要更紧就 `--max-turns`。
 */
export const DEFAULT_TURN_BUDGET = 3000;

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
/**
 * 三个插件往这次运行里挂的东西：工具贡献 · 配置口袋 · 提示词标志。
 *
 * ## 为什么三样一起在这一个函数里给
 *
 * 它们各自都是 `AgentConfig` 上的**一个键**，而这份配置是靠若干次 `...` 展开拼起来
 * 的——同一个键写两处，后写的把前一处整个盖掉，且**没有任何一处会报错**。
 * `extraTools` 已经在桌面那侧栽过一次（两个分支各写一个，一类工具悄悄消失）。
 * 于是这里的规矩是：**每个键只由一个函数产出**，插件之间的合并发生在这个函数体内，
 * 一眼看得全。这也是不给 `extensions` 配一个 `mergeExtensions` 帮手的理由——
 * 要合并的地方只有这一处，而这一处是个对象字面量。
 *
 * ## 三条纪律，各自的失败形态
 *
 *  1. **工具走 `toolExtensions` 而不是 `extraTools`**：前者在**装配之后**才求值，
 *     因此拿得到这次装配真正在用的那一份 `WorkStore` / `RunContext`。走 `extraTools`
 *     的话插件只能另造一份存储，于是流程落下的子树发不出 `work.delta`，界面上的
 *     任务列表要等下一次 `work_*` 调用才追上。
 *  2. **标志必须无条件声明**（值可以是假）：目录在 `openWorkspace` 里无条件加了，
 *     而 `when` 引用未声明的标志是**抛错**不是当假——整份系统提示词当场装不出来。
 *  3. **标志条件与工具那一侧逐字同义**：一个"提示词说你有流程、工具表里却没有"
 *     的组合，模型会照着说明去调一个不存在的工具。
 */
function pluginWiringOf(
  workspace: WorkspaceContext,
  env: EnvTable,
  work: boolean,
  team: TeamRuntimeConfig | undefined,
  lifecycleId: string,
  maxTurns: number,
  /**
   * 这一次的专家：**来源与数量一起递进来**（数一遍要 await，而本函数
   * 是同步的），两样必须出自同一个对象——`expertSuiteOf` 保证了这一点。
   *
   * 清单此前是 core 闭集里的一个变量，而唯一插值到它的 `66-subagent.md` 随子代理
   * 外置走了——节走了变量就得跟着走，否则核心那份兜底值会压掉这里递进来的真值。
   */
  experts: ExpertSuite,
  /**
   * 这一次有多少份技能。**与专家那一栏同一条理由**（列表要 await，本函数是同步的）。
   *
   * 递的是一个数不是那份清单：清单从前整份进系统提示词（实测 2,287 字符 / 每轮必发），
   * 现在改由不给 `name` 的 `Skill` 按需取，那一节只留一句带数量与入口的指针。
   *
   * 漏递它的现象是**不响**：那一节照常渲染，数被插件那句兜底话顶掉。
   */
  skillCount: number,
  /**
   * 内核级插件贡献的工具。**接在这一个函数里**，与七个能力块共用同一个键——
   * `toolExtensions` 只由本函数产出，写两处的话后写的把前一处整个盖掉且不报错。
   */
  pluginTools: readonly ToolExtension[],
  /**
   * 图像那两块各自的外发。**由调用方从共用的那份模型档案算好递进来**
   * （`readSystemConfig` 是异步的，而本函数是同步的），哪一块没被指派模型档案，
   * 哪一块就是 `undefined`、整块不装。
   *
   * **两块分开递**，不是一个带两个可选方法的端口：它们是两次不同的指派、两份不同的
   * 账单，而且识图只读、生图会写盘。
   *
   * 端点与密钥**不进那两个包的任何一处**：它们闭在这两次外发里，由 core 造。
   * 两个插件包一个字节都不出网，各自有机检守着这条。
   */
  images: {
    readonly describe: ((input: ImageDescribeCall) => Promise<string>) | undefined;
    readonly generate: ((input: ImageGenerateCall) => Promise<GeneratedImageBytes>) | undefined;
  },
): Partial<AgentConfig> {
  const workflow = capabilityEnabled(env, ENV_KEYS.workflow);
  const subagent = capabilityEnabled(env, ENV_KEYS.subagent);
  /*
   * 上下文窗口。**与状态栏、`/context` 读同一句解析**（`contextWindowOf`）：
   * 各写一份的话，"什么算配了"会有两个答案，而分岔的现象是百分比显示得好好的、
   * 上下文管理却整块没装。
   */
  const contextWindow = contextWindowOf(env);
  /*
   * **团队要往工作项面加两样**（那一支执行者 + 那一道闸），而它们必须写在工作项那个
   * 键里。两样一起给、由 `teamWorkContribution` 一处产出：只配了其中一样的部署会得到
   * 一棵**判不出归属**的树。
   *
   * 命令行**不给 `executors`**：它没有执行体注册表（那要起进程、起运行，本包一次性
   * 跑完就退）。与搬家之前一字不差——指派给成员或后台作业的项在命令行上不会自己跑。
   */
  const workConfig: WorkConfig = {
    lifecycleId,
    ...(team === undefined ? {} : teamWorkContribution(team)),
  };
  const extensions = {
    ...(work ? { [WORK_CONFIG_KEY]: workConfig } : {}),
    ...(subagent
      ? {
          [SUBAGENT_CONFIG_KEY]: {
            experts: experts.source,
            /*
             * **专家自己的那份正文递下去**（`topos-expert-market` 已知口子 ⑧）。
             * 少这一行，一个专家包里的成员被派出去时用的仍是宿主的人格，
             * 而它自己那几百行正文一个字都到不了模型。
             */
            definitions: experts.definitions,
            lifecycleId,
            newId: () => randomUUID(),
            // 子代理吃同一份预算：它半路撞上限同样是"停在原地"，
            // 而父代理拿回的会是一份没做完却看着像结论的东西。
            maxTurns,
          },
        }
      : {}),
    ...(team === undefined ? {} : { [TEAM_CONFIG_KEY]: team }),
    [MEMORY_CONFIG_KEY]: {},
    /*
     * **交付面无条件装上**，与从前那个"缺省为真"的 `artifactTools` 逐字同义：
     * 产出交付物是任务的正常组成部分，而资料库不需要任何外部通道
     * （不像 `ask_user` 要应答通道）。这里给的是一份空配置——约定输出目录、
     * 保留策略都取插件自己的缺省，宿主不替它决定。
     */
    [ARTIFACT_CONFIG_KEY]: {},
    /*
     * **技能无条件装上**，与它从前在 `DEFAULT_TOOL_NAMES` 里当第一项逐字同义
     * （"顺序即呈现顺序：技能在前，它决定怎么干"）。这里给的是一份空配置——
     * 来源取插件自己的三层叠加缺省（`<ws>/skills` > `<home>/skills` > 包自带），
     * 宿主另给一份目录的话，两份配置必然漂移。
     *
     * 不装的后果**不响**：模型看不见清单、也没有 `Skill`，它不会报错，
     * 只会把每件事从头自己想一遍——而包里预制的那批做法说明一个字都用不上。
     */
    [SKILL_CONFIG_KEY]: {},
    /*
     * **图像那两块：给了外发才装，而且各给各的。** 指派本身就是那个开关——用户在桌面端
     * 「插件」页上为某一块指派了模型档案才有它，而那份档案与桌面端共用同一个文件。
     *
     * 本包**不给第二个开关**（没有 `ENV_KEYS.image*` 这种东西）：那样一台机器上就有两个
     * 都能让 `image_describe` 消失的地方，而命令行里没有任何一处说得出这次是哪一个在
     * 起作用。要临时关掉，取消那一块的指派即可。
     */
    ...(images.describe === undefined
      ? {}
      : { [IMAGE_UNDERSTANDING_CONFIG_KEY]: { port: { describe: images.describe } } }),
    ...(images.generate === undefined
      ? {}
      : { [IMAGE_GENERATION_CONFIG_KEY]: { port: { generate: images.generate } } }),
    /*
     * **上下文管理：配了窗口就装，没配就整块不装。**
     *
     * 从前这里一个键都不给，理由是"本包不猜一个上限"——那一半今天仍然成立，
     * 也仍然照办（见下面 `undefined` 那一支）。但它当初连**配了的那种情形**一起
     * 挡掉了，而那是另一回事：用户把 `TOPOS_MODEL_CONTEXT_WINDOW` 填得明明白白，
     * 得到的仍然是零，那个数只喂状态栏与 `/context` 的显示。**配了也没用 = 配置项
     * 是摆设**，且没有任何一处说得出来。
     *
     * **不跟桌面那侧的假定值**（`ASSUMED_CONTEXT_WINDOW`，今天是 1M）。两个组合根的
     * 装配本来就不必相同，而这里的差别有它自己的理由：桌面那侧当初必须假定，是因为
     * 它对"没配窗口"的降级**看不见**；命令行早就有一种看得见的形态——状态栏与
     * `/context` 不显示百分比。看得见的降级不需要用一个猜出来的数去补。
     *
     * **一律 `notify`，不装自动压缩。** 压缩改写模型看到的历史，那是宿主必须自己做的
     * 决定，而本包**没有任何一处关得掉它**（桌面那侧有 `autoCompact` 那一格）。
     * 在没有开关之前替用户选 `auto`，等于让他某天发现自己的对话被悄悄折叠了。
     */
    ...(contextWindow === undefined
      ? {}
      : { [CONTEXT_CONFIG_KEY]: { limitTokens: contextWindow, mode: 'notify', lifecycleId } }),
  };
  return {
    toolExtensions: [
      ...(work ? [workToolExtension()] : []),
      teamToolExtension(),
      /*
       * "没有工作项就整块不装"这条判定**在插件那一侧**（拿不到存储即返回空表），
       * 因此这里只判部署开关，不再重复一遍 `work &&`。
       */
      ...(workflow
        ? [
            workflowToolExtension({
              source: createNodeWorkflowSource({ dir: workspace.scope.paths.workflows }),
            }),
          ]
        : []),
      /*
       * **记忆没有开关**，与从前那行 `memory: {}` 逐字同义。落点与寿命一并交给
       * 标准布局（`<ws>/memory`、`<home>/users/<uid>/memory`）：宿主另给一份目录，
       * 两份配置必然漂移。
       *
       * 不拨的后果**没有任何现象**：工具表里少三条，模型不报错，它会转头用 `Write`
       * 把「用户叫小明」写进 `files/notes/user-profile.md`，看上去还挺像回事。
       */
      memoryToolExtension(),
      /*
       * 产物四件套。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是
       * 一段"教它用 `artifact_publish`"却没有那个工具的提示词，而且**不响**。
       */
      artifactToolExtension(),
      /*
       * `Skill`。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是一段
       * "先看清单、再用 `Skill` 取正文"却没有那个工具的提示词，而且**不响**。
       *
       * 走 `toolExtensions` 而不是 `extraTools`：来源缺省要从 `run` 上的工作区推
       * （三层叠加的第一层是 `<ws>/skills`），而造 `extraTools` 的时候 `run` 还不存在。
       */
      skillToolExtension(),
      /*
       * 溢出内容的回读（`blob_read`）。**跟着溢出策略走**，而溢出**默认装上**——
       * 不装的话一次 `yes` 就能把上下文撑爆。本包不给 `SPILL_CONFIG_KEY`，
       * 也就是要那个默认。
       */
      blobReadToolExtension(),
      /*
       * 图像那两块，**各一条**。必须与上面那两个配置键同进同出：只给键不给贡献，
       * 模型手里就少一件工具，而**一处都不报错**。
       *
       * 这里不再判一次"配没配"：插件那一侧拿不到配置就返回空表，两处判定必然漂移。
       */
      imageUnderstandingToolExtension(),
      imageGenerationToolExtension(),
      /*
       * **内核级插件排在最后**：它们与 core 同权限，但排序是一句关于"谁先占住这个
       * 名字"的话——把三方贡献排在内置之前，一个装了插件的机器上 `Bash` 可以被
       * 悄悄换掉，而工具表里看不出任何异样。
       *
       * 这一行就是这条链的落点：`bootKernelPlugins` 从前在各包的 `src` 下只命中
       * core 自己，于是放进 `<home>/plugins/` 的包没有任何宿主会加载它。
       */
      ...pluginTools,
    ],
    /*
     * **派生运行那一层的三条**。顺序逐字照搬 core 从前那份 `BUILTIN_AGENT_EXTENSIONS`
     * （收孤儿 → 子代理面 → 成员名册）。
     *
     * 命令行不给成员名册的池子（`TEAM_CONFIG_KEY` 里没有 `members`），因此第三条这次
     * 整块不装——与搬家之前一字不差：本包从来没有过 `members`。
     */
    agentExtensions: [workAgentExtension(), subagentAgentExtension(), teamAgentExtension()],
    /*
     * 能力块自己的装配配置。core 一个键都不认识，只负责原样带到它该到的地方。
     *
     * **`CONTEXT_CONFIG_KEY` 跟着窗口走**（形状与理由见上面 `extensions` 里那一段）：
     * 配了 `TOPOS_MODEL_CONTEXT_WINDOW` 就装临近提醒，没配就整块不装。
     * "本包不猜一个上限"那条裁决没有变——变的只是"配了的时候也当没配"。
     *
     * **也没有 `TEAM_ADMIN_CONFIG_KEY`**：会话选择存哪是宿主的事，而命令行一次性
     * 跑完就退，没有"下一轮"可言。同样与搬家之前一字不差。
     */
    extensions,
    promptContext: {
      flags: {
        [WORKFLOW_PROMPT_FLAG]: work && workflow,
        [MEMORY_PROMPT_FLAG]: true,
        [WORK_PROMPT_FLAG]: work,
        /*
         * 审批那一节跟着工作项走（它讲的是"需要审批的工作项怎么登记"），而它还要求
         * 这次部署真的有应答通道——命令行的 `ask` 是无条件装的。与 core 里那条
         * `work && (permission || ask)` 逐字同义。
         */
        [APPROVAL_PROMPT_FLAG]: work,
        ...subagentPromptFlags({ extensions }),
        ...teamPromptFlags({ extensions }),
        ...artifactPromptFlags({ extensions }),
        ...skillPromptFlags({ extensions }),
        /*
         * **恒假**：这一节讲的是"运行时会替你压缩历史"，而本包给的一律是
         * `mode: 'notify'`——一条压缩策略都不装，说这句话就是骗模型。
         * 装上上下文配置之后它仍然恒假，理由从"配置缺席"换成了"那一档不压缩"，
         * 而两者对这一节是同一个答案。
         *
         * 如实记一笔已知欠账：同一节里还有一段讲的是溢出回读（"按定位符回读"），
         * 而溢出**是装着的**。两件事共用一个标志，于是命令行上模型手里有 `blob_read`
         * 却没被告知过它。这是搬家**之前就有**的形态（那时 `compaction` 的判据同样是
         * `context?.mode === 'auto'`，而本包从不设 `context`），本次一字未改。
         */
        [CONTEXT_PROMPT_FLAG]: false,
      },
      /**
       * 团章三样 + 专家清单 + 技能清单。**核心闭集里已经没有它们了**，
       * 重名闸保证不会被兜底值压掉。
       */
      vars: {
        ...subagentPromptVars(experts.count),
        ...teamPromptVarsOf({ extensions }),
        ...skillPromptVars(skillCount),
      },
    },
  };
}

async function capabilitiesOf(
  run: RunContext,
  options: TurnRunOptions,
  ask: InputResponder,
  emit: AgentEventSink,
): Promise<Partial<AgentConfig>> {
  const env = options.env ?? {};
  const workspace = run.session.workspace;
  /*
   * **壳由宿主解析**（`topos-windows-runnable` D-W1），一次算好给下面两处用。
   *
   * 不传的后果在 Unix 上看不出来：`createBashTool` 的缺省 `/bin/bash` 就在那儿。
   * Windows 上那个文件不存在，第一次 Bash 调用即 `launch-failed` → `never-ran`
   * → 终止整轮。命令行与桌面必须用同一份解析，否则同一台机器上两个客户端对
   * 同一条命令的理解会分叉。
   */
  const shell = resolveAgentShell({ platform: process.platform, env });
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
  const work = capabilityEnabled(env, ENV_KEYS.work);
  /*
   * **专家来源与专家清单一起算，且只算一次**（`expertSuiteOf`）。
   *
   * 三个消费者：子代理拿来源、提示词那一节拿清单、团队拿它校验成员。分头算的后果
   * 是清单里有而取不到（模型照着清单派人，撞一句「没有这个专家」），或者团队校验
   * 用的名单少了插件带来的那些——两种都不响。
   */
  const experts = await expertSuiteOf(workspace, options.pluginExperts ?? []);
  const team = await teamSuiteOf(workspace, env, experts.source);
  return {
    // **技能安装工具**：它写 `<home>/skills/`，而那在 agent 沙箱的可写边界之外——
    // 模型用 `Bash` 跑 `topos skill add` 必然失败（实测撞到过）。给它一个直接的
    // 工具是唯一走得通的路，代价是**模型能改自己此后的行为指引**，
    // 因此每一次都要用户当场点头。
    //
    // 仍走 `extraTools` 而不是进缺省工具表：装不装是部署方的决定。实现住在
    // `@topos/plugin-skill`，因为桌面宿主也要同一份（它引不到本包）。
    extraTools: capabilityEnabled(env, ENV_KEYS.skillInstall)
      ? [
          createSkillInstallTool({
            ask,
            // 落点是用户级：技能跟着人走（core 的裁决，见 `skill.ts` 的注释）。
            skillsDir: path.join(workspace.process.home, USER_SKILLS_DIRNAME),
            signal: run.signal,
          }),
        ]
      : [],
    /*
     * **七个能力块插件的装配**：工具贡献 · 派生运行扩展 · 配置口袋 · 提示词标志与变量，
     * 四个键**一处产出**（理由见那个函数的文件注释）。
     */
    ...pluginWiringOf(
      workspace,
      env,
      work,
      team,
      options.lifecycleId ?? LIFECYCLE_ID,
      options.maxTurns ?? DEFAULT_TURN_BUDGET,
      experts,
      /*
       * 技能数取**三层叠加的那一份**——与 `skillToolExtension()` 这次真正装上的
       * 来源是同一个对象（插件按工作区记一份）。本包无条件装技能，因此这里不再
       * 重复一遍那个判定；两边分家的现象是"报了 16 份、`Skill` 一份都取不到"，
       * 而那不报错。
       */
      (await workspaceSkillSource(workspace).list()).length,
      options.pluginTools ?? [],
      /*
       * **两次外发都从共用的那份模型档案来**（`<home>/config.json` 的 `models.bindings`
       * 里，两个各自的键）。
       *
       * 与桌面端读的是同一个文件——模型档案那边开篇就写着「三端共读同一份」，
       * 各存一份的下场是同一台机器上要配两遍，而配出来的东西结构还不一样。
       * **绑定键从插件包引，不抄字面量**：抄错一个字的后果是那一块安静地不装。
       *
       * **生图这一半命令行照装**：写盘在这个宿主上受的是同一道 `guardWriteMode` /
       * `guardWritePath`——`--read-only` 跑起来的那一轮一次外发都不会发。差别只有一处，
       * 且是明确的降级：命令行今天对扩展事件是静默丢弃的，所以画完那张卡没人看，
       * 工具返回的落点照样印在转录里。
       *
       * 端点与密钥闭在这两次外发里，两个插件包一个字节都不出网。**中止信号也闭在
       * 里面**：工具面拿不到它，不给就等于 Ctrl-C 之后那次外发还在跑。
       */
      await imagePortsOf(workspace, run.signal),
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
    env: buildAgentProcessEnv({ platform: process.platform, env }),
  };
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
      const capabilities = await capabilitiesOf(run, options, responders.ask, channel.emit);
      const agent = createAgent(run, {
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
        // 记忆**由本宿主显式拨开**（`@topos/core` 不给默认值是对的：记忆跨会话长期
        // 有效，那是部署方要自己拍板的事）。它现在住在 `@topos/plugin-memory`，
        // 因此那一拨发生在 `pluginWiringOf` 里——三个键必须一处产出，见那边的注释。
        maxTurns: options.maxTurns ?? DEFAULT_TURN_BUDGET,
        ...(options.boundary === undefined ? {} : { boundary: options.boundary }),
        ...(options.now === undefined ? {} : { now: options.now }),
      });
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
      run.dispose();
      options.observeRun?.('released', run);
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
      return await createTurnRunBody({ ...options, session })(channel);
    } finally {
      session.dispose();
      workspace.dispose();
    }
  };
}
