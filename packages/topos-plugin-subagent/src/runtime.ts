/**
 * 子代理插件**接进一次运行**的那几样：配置口袋、派生运行扩展、提示词目录。
 *
 * ## 为什么走 `agentExtensions` 而不是 `toolExtensions`
 *
 * 一次安装要**同时**交出三样，而三样必须闭着同一个 suite：并回工具表的三个工具、
 * 挂在步首排空收件箱的那条拦截器、收场时等在飞子代理的那一下。工具贡献那个口子
 * 在 `createToolSuite` **内部**求值（那时 suite 还不存在），拦截器注册表在 `start()`
 * 里求值（那时工具表早就定型了）——两边都站不到那个点上。论证写在 core 的
 * `composition/agent-extensions.ts` 文件头：那个"环"其实是一条直线，缺的只是
 * 直线中间那个求值点。
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expertDefinitionsOf, pluginPromptFlag } from '@topos/core';
import type { ExpertSource, RunContext, SectionOrigin } from '@topos/core';
import { RUN_INTERCEPTOR_ORDERS, type AgentExtension } from '@topos/core/extension';
import { runContribution, type PluginRunContribution } from '@topos/plugin-node-api';
import { workConfigOf } from '@topos/plugin-work';

import { createSubagentSuite, type SubagentSuiteConfig } from './suite.js';
import type { SubagentRegistry } from './registry.js';

const activeRegistries = new WeakMap<RunContext, SubagentRegistry>();

export function subagentRegistryFor(run: RunContext): SubagentRegistry | undefined {
  return activeRegistries.get(run);
}

/** 本包的 id。提示词目录的来源标识与它一致，`order` 越界时错误信息里印的就是它。 */
export const SUBAGENT_PLUGIN_ID = '@topos/plugin-subagent';

/**
 * 配置口袋里的键。**由本包导出成常量**，组合根引它而不是抄一遍字面量。
 *
 * 它与 `SUBAGENT_ASSIGNEE_KIND` 刻意是**同一个字符串**：一次部署里"装没装子代理"与
 * "工作项树上那些项归谁跑"说的是同一件事，两个常量各写一份就多一次拼错的机会。
 */
export const SUBAGENT_CONFIG_KEY = 'topos.subagent';

/** 子代理提示词节的 manifest 标识。 */
export const SUBAGENT_PROMPT_ID = 'subagent';

/** 标准 catalog 由插件 id 派生出的装配标志（`66-subagent.md` 的 `when`）。 */
export const SUBAGENT_PROMPT_FLAG = pluginPromptFlag(SUBAGENT_PLUGIN_ID);

/**
 * 「派发前要过用户确认」的动态标志（`67-subagent-ask.md` 的 `when`）。
 *
 * 由本插件在提示词贡献上声明（`plugin.ts` 的 `flagNames`），在运行附件里赋值
 * （`subagentRunContribution().attach`）。判据与建工具时有没有确认闸是**同一个字段**
 * （`SubagentConfig.ask`）：那一小节说「用户会当场确认」，就必须真有人会来确认。
 */
export const SUBAGENT_ASK_PROMPT_FLAG = 'subagentAsk';

/**
 * 本次运行的子代理面配置。**不给这个键即整块不装**——多一个执行世界就多一份沙箱策略、
 * 多一套成本，那是部署方要显式选择的东西。
 *
 * 与 `SubagentSuiteConfig` 的差别只有一条，而它是"这一次装配才知道的东西"：
 * `workStore` 由安装点当场填（本次运行那一份存储），配置里给不出也不该给。
 *
 * 曾经还有一个 `inheritedTools`——把父运行装好的工具表交下去，好让派生配置按白名单
 * 裁一遍。那一刀已经撤掉（`child.ts` 那段写了长的），字段随之取消：留着一个没有
 * 消费者的入参，下一个人会以为填了它就起作用。
 */
export type SubagentConfig = Omit<SubagentSuiteConfig, 'workStore'>;

/** 本包从 `AgentConfig` 上只读这一样。 */
export interface SubagentHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

/** 取本次运行的子代理配置。**认不出即整块不装**。 */
export function subagentConfigOf(config: SubagentHostConfig): SubagentConfig | undefined {
  return config.extensions?.[SUBAGENT_CONFIG_KEY] as SubagentConfig | undefined;
}

/**
 * 收尾前把**在飞的子代理**等回来，再把收件箱最后排空一次。
 *
 * 不等的后果实测过，是同时发生的三件事：子会话继承了父运行的中止信号，宿主一
 * `run.dispose()` 它就变成 `interrupted`、`summary` 为空（活干了一半被掐死）；
 * 报告落进一个再也不会被排空的收件箱（排空钩子挂在步首，且随本次运行摘掉，而
 * 收件箱与账本都是按运行造的），模型永远看不到；而 `subagent_start` 的返回值
 * 还明写着「它的报告完成后会自己出现在你的上下文里」。
 *
 * **等待不设人造超时**：子代理自己有轮数预算，用户按停会经中止信号一路传下去，
 * 两条路都会让这里解开。再叠一个墙钟只会多一种说不清的收场。
 *
 * 报告进的是**会话日志**，所以这一轮来不及用上它，下一轮却看得见——那份工作不再白做。
 * 模型想在**本轮**用上结论，路是 `subagent_wait`（那是它自己的决定）。
 *
 * **收尾不许把运行拖下水**：等待或投递出问题，最多是少看一眼报告。
 */
async function settleSubagents(subagents: {
  registry: SubagentRegistry;
  deliver(): Promise<unknown>;
}): Promise<void> {
  try {
    await subagents.registry.waitFor();
    await subagents.deliver();
  } catch {
    // 见上：少一份报告，比把一次跑完了的运行拖成失败便宜得多。
  }
}

/**
 * 子代理面。**不给 `subagent` 配置即整块不装。**
 *
 * 这一条就是那个"环"的原样落点：`createSubagentSuite` 要**装好的那批工具**当裁剪源
 * （白名单里写了一个本次没装的工具是配置错误，而这件事只有这里判得出来）、要**同一个**
 * 工作项存储（各造一份的话两边基线互不知情，一方写完另一方下次 diff 会把早就存在的项
 * 报成一次刚发生的新增）；交出去的三样又分别落在工具表、拦截点与收场上。
 *
 * **「成员不许派子代理」这条禁令不在这里**：它是团队的规矩，由 `@topos/plugin-team`
 * 在造成员的派生配置时把本包这个键整个删掉来兑现。做在这里的话，本包就要反过来
 * 认识团队，而依赖方向是 team → subagent。
 */
export function subagentAgentExtension(): AgentExtension {
  return ({ run, config, suite }) => {
    const own = subagentConfigOf(config);
    if (own === undefined) {
      return undefined;
    }
    const subagents = createSubagentSuite(
      run,
      config,
      own,
      suite.tools.map((tool) => tool.name),
    );
    activeRegistries.set(run, subagents.registry);
    return {
      tools: subagents.tools,
      interceptors: [
        {
          id: 'subagent-inbox',
          // 座次由 core 的公示表给：它与 `work-injection`(30)、`memory-injection`(40)
          // 的相对次序是**跨包**约束，自带一个数字等于让它有两个出处。
          order: RUN_INTERCEPTOR_ORDERS['inject-late'],
          // 钩子闭着**上面这一个** suite。座次没变，变的只是它从哪来。
          attach: () => subagents.attach(),
        },
      ],
      settle: async () => {
        try {
          await settleSubagents(subagents);
        } finally {
          activeRegistries.delete(run);
        }
      },
    };
  };
}

/**
 * 本包自带的提示词节所在目录（`66-subagent.md` 与 `67-subagent-ask.md`）。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`。
 */
export const SUBAGENT_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`**，因此这件事不能留给组合根自己拼：缺省是核心来源，
 * 而核心来源允许的区间是 [0, 99]——忘了这个字段，本包的节会被照单收下并插到
 * 安全约束节**之前**，且没有任何一处报错。
 */
export function subagentPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: SUBAGENT_PROMPTS_DIR, origin: { kind: 'plugin', plugin: SUBAGENT_PLUGIN_ID } };
}

/**
 * 本包两个提示词标志的**唯一翻译处**，与 core 的 `promptFlagsOf` 同一形态。
 *
 * 让组合根自己写 `{ subagent: config.subagent !== undefined }` 的话，两个宿主各写一遍，
 * 而"装了却没给标志"的后果是整份系统提示词装不出来（`UNKNOWN_FLAG`），
 * "给了标志却没装"的后果更坏——提示词里教模型用三个它手上没有的工具。
 *
 * 确认闸那一个读的是 `ask` 字段本身：`suite.ts` 把同一个字段递给 `createSubagentTools`，
 * 工具按它决定问不问用户。两处读同一个字段，提示词与行为就不会一真一假。
 */
export function subagentPromptFlags(config: SubagentHostConfig): Readonly<Record<string, boolean>> {
  const own = subagentConfigOf(config);
  return {
    [SUBAGENT_PROMPT_FLAG]: own !== undefined,
    [SUBAGENT_ASK_PROMPT_FLAG]: own?.ask !== undefined,
  };
}

/** 本包那一节要插值的变量名。**这一节只报数，不报名单**（见下）。 */
export const EXPERT_ROSTER_VAR = 'expertRoster';

/**
 * 本包那一节要插值的**专家规模**变量。
 *
 * ## 为什么是一个数，而不是那份名单
 *
 * 这里从前递的是 `expertCatalogOf(...)` 的整份输出——名字连描述逐条列出，实测随仓
 * 那批 35 位吐 **7,762 字符**，整份进系统提示词，也就是**每一轮请求都发**，而绝大多数
 * 轮次一个专家都不派。判据是：**提示词里只留「不知道就会做错事」的策略，「有什么
 * 可用」一律改成按需检索。** 名单改由 `subagent_experts` 按需取。
 *
 * ## 为什么还要报数
 *
 * 撤掉名单唯一真正的代价是"模型压根不去查"。一句不带数量、不带入口的指针等于没有：
 * 它既不知道值不值得查，也不知道从哪查起。所以那一节留下的话必须同时说得出
 * **有多少位**与**用哪个工具查**，两条各有一条用例钉着。
 *
 * 数由组合根从工作区级的专家来源数——本包不认识工作区。
 *
 * **兜底说的是状态本身，不是编一个数字。** 「数量未知」与「有 0 位专家」是两件事，
 * 而后者会让模型直接放弃派人。判据落在"不是一个数"上。兜底里也不许出现「装配」
 * 这类只有开发者才有上下文的词——模型据此做不出任何不同的下一步。
 */
export function subagentPromptVars(expertCount?: number): Readonly<Record<string, string>> {
  return {
    [EXPERT_ROSTER_VAR]: expertCount === undefined ? '数量未知' : `${String(expertCount)} 位`,
  };
}

interface SubagentRunSeed {
  readonly experts: ExpertSource;
  readonly definitions: SubagentConfig['definitions'];
  readonly extraWritableRootsByMode?: SubagentConfig['extraWritableRootsByMode'];
}

function subagentRunSeedOf(config: SubagentHostConfig): SubagentRunSeed {
  const seed = config.extensions?.[SUBAGENT_CONFIG_KEY] as SubagentRunSeed | undefined;
  if (seed === undefined) {
    throw new Error('子代理运行贡献尚未完成物化。');
  }
  return seed;
}

/** 子代理 owner 对一次运行的完整物化与附件；组合根只提供领域无关事实。 */
export function subagentRunContribution(): PluginRunContribution {
  return runContribution({
    platformNeeds: { delegatedWritableRoots: true },
    async materialize(context) {
      const expertCount = (await context.experts.list()).length;
      const seed: SubagentRunSeed = {
        experts: context.experts,
        definitions: expertDefinitionsOf(context.expertPackages),
        ...(context.delegatedWritableRootsByMode === undefined
          ? {}
          : { extraWritableRootsByMode: context.delegatedWritableRootsByMode }),
      };
      return {
        extensions: { [SUBAGENT_CONFIG_KEY]: seed },
        promptVars: subagentPromptVars(expertCount),
      };
    },
    attach(context) {
      const work = workConfigOf(context.config);
      if (work?.lifecycleId === undefined) {
        throw new Error('子代理运行需要 Work 提供当前生命周期。');
      }
      const seed = subagentRunSeedOf(context.config);
      const config = {
        ...context.config,
        extensions: {
          ...context.config.extensions,
          [SUBAGENT_CONFIG_KEY]: {
            ...seed,
            lifecycleId: work.lifecycleId,
            newId: () => randomUUID(),
            ask: context.input,
            ...(context.config.maxTurns === undefined ? {} : { maxTurns: context.config.maxTurns }),
            ...(context.config.maxToolFailures === undefined
              ? {}
              : { maxToolFailures: context.config.maxToolFailures }),
            ...(context.config.maxRetryableFailures === undefined
              ? {}
              : { maxRetryableFailures: context.config.maxRetryableFailures }),
          } satisfies SubagentConfig,
        },
      };
      /*
       * **确认闸的标志在这里赋值，不在 `materialize`**：物化阶段的上下文没有应答通道
       * （`PluginRunContext` 没有 `input`），而标志的判据就是上面那个 `ask` 字段——
       * 从刚拼好的配置里读，与工具面读的是同一份。团队插件的 `run-contribution.ts`
       * 是同一形态。
       */
      return {
        config: {
          ...config,
          promptContext: {
            ...config.promptContext,
            flags: {
              ...config.promptContext?.flags,
              [SUBAGENT_ASK_PROMPT_FLAG]:
                subagentPromptFlags(config)[SUBAGENT_ASK_PROMPT_FLAG] === true,
            },
          },
        },
        close() {},
      };
    },
  });
}
