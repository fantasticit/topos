/**
 * 四层作用域里**本宿主开得起来的那三层**：进程 · 工作区 · 会话，外加传输层。
 *
 * 这里只回答「怎么把一层开出来」，不回答「这一层里装哪些能力」——后者在
 * `runtime-capabilities.ts` 与 `runtime-plugin-wiring.ts`。两件事分家的理由是：
 * 开层是**每条命令都要走**的（`topos ws`、`topos artifact`、`topos report` 全都只开
 * 到工作区就够了），而装能力只有真要跑模型的那条路才走。混在一处的话，
 * 一条只想列一下工作区的命令也得把七个插件包拖进来。
 *
 * **提示词目录在这里给，是因为它挂在工作区上**（`openWorkspaceContext` 的参数），
 * 而不是因为它属于插件装配——两者的开关分别在这里和标志那一侧，理由见下面的长注释。
 */
import {
  createOpenAITransport,
  createProcessContext,
  createTextExcerptProvider,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';
import type {
  ModelTransport,
  ProcessContext,
  PromptDirectory,
  SessionContext,
  UsageField,
  WorkspaceContext,
} from '@topos/core';

import { artifactPromptDir } from '@topos/plugin-artifact';
import { automationPromptDir } from '@topos/plugin-automation/node';
import { contextPromptDir } from '@topos/plugin-context';
import { memoryPromptDir } from '@topos/plugin-memory';
import { skillPromptDir } from '@topos/plugin-skill';
import { subagentPromptDir } from '@topos/plugin-subagent';
import { teamPromptDir } from '@topos/plugin-team';
import { wikiPromptDir } from '@topos/plugin-wiki';
import { workPromptDir } from '@topos/plugin-work';
import { externalPromptDir } from '@topos/plugin-external-agent';
import { workflowPromptDir } from '@topos/plugin-workflow/node';

import type { ModelEndpointConfig } from './config.js';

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
    ...(endpoint.auth === undefined ? {} : { auth: endpoint.auth }),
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
  /**
   * 这个进程装起来的**内核插件贡献的提示词目录**（`bootCliKernelPlugins` 的返回值）。
   *
   * **只有真要跑模型的那两条路给**（一次性运行与持续会话）：`topos ws` / `artifact` /
   * `report` 这些命令根本不装插件，给了反而要求它们先走一遍授信。
   *
   * `origin` 已在注册面那一层被改写成贡献者（因此区间是 [50, 89]），这里一个字节
   * 都不动它。**标志那一半在 `pluginWiringOf`**——两者同进同出，理由见那边。
   */
  readonly pluginPromptDirs?: readonly PromptDirectory[] | undefined;
}

/**
 * **这个宿主无条件装上的那几个插件提示词目录。**
 *
 * 无条件加，**开关只在标志那一侧**（`pluginWiringOf` 里的 `promptContext.flags`）：
 * 目录加了而标志没声明，`assemblePrompt` 会对 `when: …` 抛 `UNKNOWN_FLAG`，
 * 整份系统提示词当场装不出来。两者因此必须同进同出——而"同进"最省事的写法就是
 * 目录永远在、标志按能力开关取值。
 *
 * **一律用各包导出的 `xPromptDir()`，不要自己拼 `{ dir }`**：那个函数带着
 * `origin: { kind: 'plugin' }`，而缺了它就按核心来源算，区间从 [50, 89] 松成
 * [0, 99]——插件的节于是能插到安全约束节之前，且没有任何一处报错。
 *
 * **提成一个具名常量而不是留在下面那个对象字面量里，是为了让这条规矩验得了**
 * （`test/commands/prompt-dirs.test.ts`）。桌面宿主那侧的 `HOST_PROMPT_DIRS` 早就
 * 是这个形态、也早就有那条用例；命令行这边此前没有，于是那道闸在这个宿主上
 * **一个字都不会说**。
 */
export const CLI_PLUGIN_PROMPT_DIRS: readonly PromptDirectory[] = [
  workPromptDir(),
  externalPromptDir(),
  workflowPromptDir(),
  subagentPromptDir(),
  teamPromptDir(),
  memoryPromptDir(),
  contextPromptDir(),
  artifactPromptDir(),
  skillPromptDir(),
  /*
   * 知识库那一节。**目录无条件加，开关只在标志那一侧**（`pluginWiringOf` 的
   * `wikiPromptFlags`）——与上面每一项同一条规矩，两个方向的失败形态见上面那段。
   */
  wikiPromptDir(),
  /*
   * 定时任务那一节。**目录无条件加，开关只在标志那一侧**（`pluginWiringOf` 的
   * `AUTOMATION_PROMPT_FLAG`）。
   *
   * **那个标志由工具贡献推导出来，不是一个写死的值**（`automationWiringOf`）：
   * 装出了工具它就为真，没装就为假，两者由构造保证同进同出。命令行这一支的工具与
   * 存储已经装上（tasks §8），因此它**常态为真**。
   *
   * 这段话一度写的是"这个宿主今天把那个标志置假"——那在 §7 落地、§8 还没做的那个
   * 中间态里是对的（模型手里一件相关工具都没有，渲染这一节会得到本文件反复警告的
   * 那个组合："提示词说你建得了定时任务，工具表里没有"）。**§8 落地时改了实现却没
   * 回头改这段话**，于是它反了一轮。
   *
   * 目录仍然无条件加，是因为标志与目录必须同进同出，而"同进"最省事的写法就是
   * 目录永远在。
   */
  automationPromptDir(),
  /*
   * **图像那两块刻意不在这张表上，那不是漏了。** 两个包一节提示词都不贡献：
   * 它们从前那两节逐句都是 `image_describe` / `image_generate` 自己描述的同义
   * 复述，而系统提示词与工具描述每一轮都发，写两遍就付两遍钱。判据与守它的用例
   * 在两个包各自的 `test/no-prompt-section.test.ts`（**两份，各守各的**）。
   */
];

export function openWorkspace(
  runtime: ProcessContext,
  options: WorkspaceOptions,
): Promise<WorkspaceContext> {
  return openWorkspaceContext(runtime, {
    userId: options.userId,
    workspaceId: options.workspaceId,
    createIfMissing: options.createIfMissing,
    promptDirs: [
      ...CLI_PLUGIN_PROMPT_DIRS,
      /*
       * **三方内核插件那一批排在最后**，与工具那一侧同一条理由：它们与 core 同权限，
       * 但排序是一句关于"谁先占住这个位置"的话。真撞上核心的节 id 时装配当场抛
       * （`DUPLICATE_SECTION_ID`），谁都顶不掉谁。
       *
       * **它们的 `when` 引用的标志由 `pluginWiringOf` 声明**，两者同进同出：
       * 这里加了目录而那边漏了标志，`UNKNOWN_FLAG` 会把整份系统提示词打死。
       *
       * 它们**不在 `CLI_PLUGIN_PROMPT_DIRS` 里**：那份常量是"本宿主编译期就定死的
       * 那几个"，而这一批是运行时发现的，来源已在注册面那一层改写过。
       */
      ...(options.pluginPromptDirs ?? []),
    ],
    ...(options.root === undefined ? {} : { root: options.root }),
  });
}

/** 开一个会话上下文。持续会话把它**跨轮持有**，一次性模式开完就关。 */
export function openSession(workspace: WorkspaceContext, sessionId: string): SessionContext {
  return openSessionContext(workspace, { sessionId });
}
