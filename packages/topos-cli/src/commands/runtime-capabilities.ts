/**
 * **这一次运行到底能做什么**——把「这台机器 / 这个工作区此刻的事实」变成 `AgentConfig`。
 *
 * 与 `runtime-plugin-wiring.ts` 的分工是一条硬线：**本文件负责探测与读取**
 * （壳在哪、沙箱包不包得动、有哪些专家、有几份技能、三个可选模型端口有没有绑定），
 * 拼装留给那边。因此本文件里有 `await`、有 `process.platform`、有文件系统的间接读取，
 * 而那边一个都没有。
 *
 * 混在一处的代价不是行数：探测的结果**每台机器不同**，拼装的规则**每台机器相同**，
 * 两者放一起时，一条"少了件工具"的报告没法一眼判断该往哪边查。
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import {
  createOpenAITransport,
  embeddingProviderFor,
  imageDescriberFor,
  imageGeneratorFor,
  isSandboxError,
  readSystemConfig,
  USER_SKILLS_DIRNAME,
} from '@topos/core';
import type {
  AgentConfig,
  AgentEventSink,
  AuxiliaryModelTransportFactory,
  InputResponder,
  RunContext,
  UsageField,
  WorkspaceContext,
} from '@topos/core';
import {
  buildAgentProcessEnv,
  commandCapabilityOf,
  ensureDerivedWritableRoots,
  resolveAgentShell,
  type CommandBlocker,
} from '@topos/core/deploy';
import { draftsDirnameOf, outputDirnameOf } from '@topos/plugin-artifact';
import type { TeamRuntimeConfig } from '@topos/plugin-team';
import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

import { IMAGE_GENERATION_MODEL_SLOT } from '@topos/plugin-image-generation';
import { IMAGE_UNDERSTANDING_MODEL_SLOT } from '@topos/plugin-image-understanding';
import { MEMORY_EMBEDDING_MODEL_SLOT } from '@topos/plugin-memory';
import { createSkillInstallTool, workspaceSkillSource } from '@topos/plugin-skill';

import { ENV_KEYS, capabilityEnabled, type EnvTable } from './config.js';
import { expertSuiteOf, teamSuiteOf } from './expert-team.js';
import { DEFAULT_TURN_BUDGET, type TurnRunOptions } from './runtime-options.js';
import {
  CLI_ARTIFACT_CONFIG,
  pluginWiringOf,
  type CapabilityModelPorts,
} from './runtime-plugin-wiring.js';

/**
 * 本进程的运行时实例标识。
 *
 * 孤儿作业回收靠它分辨「别的实例正握着这条作业」与「上一个实例死了没来得及收场」，
 * 而猜错的代价是杀掉正在干的活。**每进程一个、绝不复用**：拿 pid 会在系统回收
 * pid 之后指向另一个进程，那正是最难查的一类误杀。
 */
const LIFECYCLE_ID = randomUUID();

/**
 * 三个可选模型端口。**读一次模型档案，答三个独立的问题。**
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
  return {
    describe: imageDescriberFor(models, IMAGE_UNDERSTANDING_MODEL_SLOT.key, { signal }),
    generate: imageGeneratorFor(models, IMAGE_GENERATION_MODEL_SLOT.key, { signal }),
    embedding: embeddingProviderFor(models, MEMORY_EMBEDDING_MODEL_SLOT.key, transportFor, {
      signal,
    }),
  };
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
       * 技能名称取**三层叠加的那一份**——与 `skillToolExtension()` 这次真正装上的
       * 来源是同一个对象（插件按工作区记一份）。本包无条件装技能，因此这里不再
       * 重复一遍那个判定；两边分家的现象是"报出一批名称、`Skill` 一份都取不到"，
       * 而那不报错。
       */
      await workspaceSkillSource(workspace).list(),
      options.pluginTools ?? [],
      /*
       * **三次外发都从共用的那份模型档案来**（`<home>/config.json` 的 `models.bindings`
       * 里，三个各自的键）。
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
       * 端点与密钥闭在这三次外发里，三个插件包一个字节都不出网。**中止信号也闭在
       * 里面**：工具面拿不到它，不给就等于 Ctrl-C 之后那次外发还在跑。
       */
      await modelPortsOf(workspace, run.signal),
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
      await derivedWritableRootsOf(workspace, env, team),
      /*
       * **派子代理之前问用户那一句走的通道**，与上面技能安装那件工具是同一个。
       *
       * 另造一份的话，那道题会走一条界面不认识的通道（与桌面宿主同一条规矩）。
       * 非交互模式下它如实回 `unavailable`，工具面据此照常派——那一档确认不存在，
       * 不是被否决。
       */
      ask,
      options.pluginContributions,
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
 * **这次交给派生运行（子代理 / 团队成员）的全部额外可写根**，绝对路径，且目录已建好。
 *
 * 两部分，缺一不可，**与桌面宿主的 `ensureDerivedWritableRoots` 逐条同构**：
 *
 *  1. **交付与草稿两个落点**——只读的那些也要交得出产出。算法在
 *     `@topos/plugin-artifact` 的 `ensureArtifactLandingRoots`，两个组合根共用一份。
 *  2. **这台机器上父运行本来就开着的那些**（非 Windows 上是 `$HOME`）。少了它，一个
 *     `workspace-write` 的子代理跑 `npm install` 会当场 `EPERM`（`~/.npm` 写不了），
 *     正是 `defaultWritableRootsFor` 上记着的那个故障。
 *
 * **不靠继承拿第 2 部分**：`childAgentConfig` 把 `extraWritableRoots` 整个换掉、
 * 不继承父代理那一份（那一份是为"用户直接在对话的那个 agent"开的）。这里显式重算，
 * 于是"派生运行能写哪儿"只有这一个答案。
 *
 * **两块都没装就返回 `undefined`**：这个函数会建目录，一次既不派子代理也没有团队的
 * 运行凭空多出两个空目录是解释不了的事。
 *
 * 给 `undefined` 而不是空表，理由只有一条：**与桌面宿主同一个形状**。不是因为下游
 * 分得开——`resolveSandboxPolicy` 对入参 `undefined` 与 `[]` 产出的策略对象逐字节相同
 * （`policy.ts` 里那句"空表与不声明不是一回事"说的是它的**输出**，不是入参）。
 */
async function derivedWritableRootsOf(
  workspace: WorkspaceContext,
  env: EnvTable,
  team: TeamRuntimeConfig | undefined,
): Promise<readonly string[] | undefined> {
  if (!capabilityEnabled(env, ENV_KEYS.subagent) && team === undefined) {
    return undefined;
  }
  return ensureDerivedWritableRoots({
    workspaceRoot: workspace.scope.root,
    homedir: workspace.process.homedir,
    platform: process.platform,
    // 目录名从产物那一块自己来，**不抄一份缺省常量**：宿主哪天配了别的 `outputDir`，
    // 抄的那份会与工具真正落盘的地方对不上。桌面宿主那边是同一份写法。
    landingDirnames: [outputDirnameOf(CLI_ARTIFACT_CONFIG), draftsDirnameOf(CLI_ARTIFACT_CONFIG)],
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
