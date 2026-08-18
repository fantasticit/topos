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
  assertTeamExpertsExist,
  beginRun,
  createAgent,
  createOpenAITransport,
  createProcessContext,
  isSandboxError,
  createTextExcerptProvider,
  openSessionContext,
  openWorkspaceContext,
  parseTeamConfig,
  USER_SKILLS_DIRNAME,
} from '@topos/core';
import type {
  AgentConfig,
  AgentEventSink,
  BoundaryGuard,
  InputResponder,
  ModelTransport,
  PermissionResponder,
  ProcessContext,
  RunContext,
  SandboxEnforcement,
  SandboxMode,
  SessionContext,
  TeamSuiteConfig,
  UsageField,
  WorkspaceContext,
} from '@topos/core';

import { createSkillInstallTool } from '@topos/core/skills';
import {
  buildAgentProcessEnv,
  commandCapabilityOf,
  resolveAgentShell,
  type CommandBlocker,
} from '@topos/core/deploy';
import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

import { ENV_KEYS, capabilityEnabled, type EnvTable, type ModelEndpointConfig } from './config.js';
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
    ...(options.root === undefined ? {} : { root: options.root }),
  });
}

/** 开一个会话上下文。持续会话把它**跨轮持有**，一次性模式开完就关。 */
export function openSession(workspace: WorkspaceContext, sessionId: string): SessionContext {
  return openSessionContext(workspace, { sessionId });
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
  const team = await teamSuiteOf(workspace, env);
  return {
    // **技能安装工具**：它写 `<home>/skills/`，而那在 agent 沙箱的可写边界之外——
    // 模型用 `Bash` 跑 `topos skill add` 必然失败（实测撞到过）。给它一个直接的
    // 工具是唯一走得通的路，代价是**模型能改自己此后的行为指引**，
    // 因此每一次都要用户当场点头。
    //
    // 仍走 `extraTools` 而不是进缺省工具表：装不装是部署方的决定。实现搬去了
    // `@topos/core/skills`，因为桌面宿主也要同一份（它引不到本包）。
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
    ...(work ? { work: { lifecycleId: options.lifecycleId ?? LIFECYCLE_ID } } : {}),
    ...(work && capabilityEnabled(env, ENV_KEYS.workflow)
      ? { workflow: { source: workspace.workflows } }
      : {}),
    ...(capabilityEnabled(env, ENV_KEYS.subagent)
      ? {
          subagent: {
            experts: workspace.experts,
            lifecycleId: options.lifecycleId ?? LIFECYCLE_ID,
            newId: () => randomUUID(),
            // 子代理吃同一份预算：它半路撞上限同样是"停在原地"，
            // 而父代理拿回的会是一份没做完却看着像结论的东西。
            maxTurns: options.maxTurns ?? DEFAULT_TURN_BUDGET,
          },
        }
      : {}),
    ...(team === undefined ? {} : { team }),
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
     * **受限进程的环境表**（D-W4）。空表在 Windows 上等于所有 Win32 程序都找不到
     * 系统目录——连 `cmd.exe` 都起不来。锁死键集合的最小可用表，仍然**不合并**
     * `process.env`（`topos-sandbox` D10）。非 Windows 返回空表：Unix 侧
     * 「PATH 里没有 git / npx」是另一笔已知欠账，本 change 不动它。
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

/** 命令能力不可用时，命令行这一侧该说的话。**与桌面那句不同**，见调用点。 */
export function commandRemedyOf(blocked: readonly CommandBlocker[], platform: string): string {
  const said = blocked.map((blocker) => {
    if (blocker === 'shell') {
      return `找不到可用的 shell。用 ${ENV_KEYS.shell} 指到一个可执行文件的**绝对路径**。`;
    }
    return platform === 'win32'
      ? `本机没有可用的沙箱：Windows 需要受限令牌启动器，路径由 ${WINDOWS_CONFINE_ENV} 指定，` +
          '或随包安装那个可选依赖。在那之前跑不了命令，读写与查找不受影响。'
      : '本机没有可用的沙箱后端，跑不了命令；`topos doctor` 会把探针的结论打出来。' +
          '读写与查找不受影响。';
  });
  return said.join('\n\n');
}

/**
 * 团队身份：**点名才有，且必须读得出来**。
 *
 * 角色固定是 `leader`：命令行前面坐着的是那个下命令的人。给 `member` 会连带
 * 禁用子代理（编排权的定义本身），而那不是这个宿主要表达的意思。
 */
async function teamSuiteOf(
  workspace: WorkspaceContext,
  env: EnvTable,
): Promise<TeamSuiteConfig | undefined> {
  const name = env[ENV_KEYS.team]?.trim();
  if (name === undefined || name === '') {
    return undefined;
  }
  const text = await workspace.teams.load(name);
  if (text === null) {
    const available = await workspace.teams.list();
    throw new Error(
      `没有名为 ${name} 的团队。${
        available.length === 0
          ? `这个工作区里一个团队都没有登记（放在 ${workspace.scope.paths.teams} 下）。`
          : `已登记的是：${available.join(' / ')}。`
      }`,
    );
  }
  const config = parseTeamConfig(text, name);
  // 引用了不存在的专家绝不能静默通过：那样召集出来的团队会少一个人，
  // 而少的那个人负责的活会安静地没人干。
  assertTeamExpertsExist(config, await workspace.experts.list());
  return { actor: { team: name, role: 'leader' }, config };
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
        requiredEnforcement: options.requiredEnforcement,
        permission: responders.permission,
        ask: responders.ask,
        // 记忆**由本宿主显式拨开**。`@topos/core` 不给它默认值是对的（记忆跨会话
        // 长期有效，那是部署方要自己拍板的事），但命令行就是那个部署方——不拨，
        // 整块记忆不装，而后果**没有任何现象**：工具表里少两条，模型不会报错，
        // 它会转头用 `Write` 把「用户叫小明」写进 `files/notes/user-profile.md`，
        // 看上去还挺像回事。实测撞到的就是这个形态。
        //
        // 落点与寿命一并交给核心的标准布局（`<ws>/memory`、`<home>/users/<uid>/memory`）：
        // 宿主另给一份目录，两份配置必然漂移。
        memory: {},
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
    await mkdir(workspace.scope.paths.files, { recursive: true });
    const session = openSession(workspace, options.sessionId);
    try {
      return await createTurnRunBody({ ...options, session })(channel);
    } finally {
      session.dispose();
      workspace.dispose();
    }
  };
}
