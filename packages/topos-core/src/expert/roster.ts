/**
 * 名册 → **真的装得上的执行者**：主 agent 变成一份 `persona` 覆盖，成员变成一份
 * `ExpertSource`（`subagent_start` 按名取得到的那种）。
 *
 * ## 只读被点名的那几份文件
 *
 * `loadExpertRoster` 按 `rosterOf(manifest)` 逐个去要文件，**没被点名的那份连读都
 * 不读**。这不是省几次 IO：一份"先把 `agents/` 全读进来再过滤"的实现，会在作者往
 * 目录里放了一份写坏的草稿时让整个包起不来，而那份草稿他从来没声明过。
 *
 * ## 工具授权由部署给，agent 文件只能声明需求
 *
 * `ExpertPackageDefaults.tools` 是部署授予的硬白名单；agent 的 `tools` 只是可选需求，
 * 最终仍要命中本轮已经注册的工具。这样市场包能说出它依赖哪个 MCP 工具，却不能凭
 * 一份数据文件注册新工具、开启 MCP 服务器或放宽沙箱。`ExpertPackageDefaults` 因此仍是
 * 必填参数：部署必须显式给出基础能力，包声明只在其上补充已存在的可选能力。
 *
 * **代价如实说**：同一个包在两台机器上，成员的工具面可以不一样。这个方向的失败
 * 看得见（「它说没有这个工具」），反过来那个方向看不见。
 *
 * ## 落盘格式走 `serializeExpertConfig`，不另拼一份 JSON
 *
 * `ExpertSource.load` 的契约是**吐文本**，而"这份文本长什么样"只该有一个答案。
 * 在这里手拼一份对象字面量，就是第二个写法，它与 `parseExpertConfig` 迟早对不上。
 */
import { personaOverrideOf, parseAgentDefinition, type AgentDefinition } from './agent-file.js';
import { agentFileOf, rosterOf, type ExpertPackageManifest } from './package.js';
import { serializeExpertConfig } from './serialize.js';
import {
  ExpertError,
  type ExpertConfig,
  type ExpertName,
  type ExpertSource,
  type ModelTier,
} from './types.js';
import type { ConfinedSandboxMode } from '../exec/index.js';
import type { PromptSectionOverride } from '../prompt/override.js';

/**
 * 一个包的名册，已经读出正文。
 *
 * `persona` 与 `members` 分开而不是一张表：它们的落点完全不同——前者进
 * `AgentConfig.expert.definition`（替换那一节提示词），后者进 `ExpertSource`
 * （被派出去）。合成一张表，"这个名字是被召唤的还是被派出去的"就要在每个使用点
 * 重新解释一遍。
 */
export interface ExpertPackageRoster {
  readonly manifest: ExpertPackageManifest;
  /** 主 agent 的定义。 */
  readonly lead: AgentDefinition;
  /** 主 agent 的正文换成的那份覆盖。**id 恒为 `persona`**，调用方指定不了。 */
  readonly persona: PromptSectionOverride;
  /** subagent 的定义，按声明顺序。 */
  readonly members: readonly AgentDefinition[];
}

/**
 * 部署级的那份缺省：这个包带来的成员**在这台机器上**能用什么。
 *
 * `tools` 不来自清单；agent 声明只会并入 `optionalTools`。`tools` 必填且不许为空——一个工具都没有的
 * 成员不是"更安全"，是派出去也干不了活，而那只会以一次跑不动的子代理收场
 * （`serializeExpertConfig` 已经为同一条理由拦过一次）。
 */
export interface ExpertPackageDefaults {
  readonly tools: readonly string[];
  readonly optionalTools?: readonly string[] | undefined;
  readonly tier?: ModelTier | undefined;
  readonly mode?: ConfinedSandboxMode | undefined;
}

/** 清单落在包根，因此包根就是清单路径去掉最后一段。 */
function rootOf(source: string): string {
  const cut = Math.max(source.lastIndexOf('/'), source.lastIndexOf('\\'));
  return cut < 0 ? '' : source.slice(0, cut);
}

/**
 * 读出名册里每一个名字的定义。
 *
 * `read` 收的是**相对包根**的路径，返回 `null` 即"没有这个文件"。做成回调而不是
 * 让本模块去读盘，与本层其余模块同一条规矩：`src/` 下除 `store/local/` 与 `node/`
 * 外禁 `node:fs`，而回报是换一种分发方式（内存、远端、压缩包）这一份一行不用改。
 */
export function loadExpertRoster(
  manifest: ExpertPackageManifest,
  read: (relativePath: string) => string | null,
): ExpertPackageRoster {
  const root = rootOf(manifest.source);
  const definitions = rosterOf(manifest).map((name) => {
    const relative = agentFileOf(manifest, name);
    const text = read(relative);
    if (text === null) {
      // **点了名却没有定义**：静默少一个人的现象是"这个团队少了个成员"，
      // 而清单上那一行看起来毫无异样。
      throw new ExpertError(
        'expert-invalid',
        `专家包 ${manifest.id} 点名了 ${name}，但 ${relative} 读不到；` +
          '清单点了名就必须有定义，静默少一个人的现象是"这个团队少了个成员"，' +
          '而清单上那一行看起来毫无异样',
      );
    }
    return parseAgentDefinition(root === '' ? relative : `${root}/${relative}`, text);
  });

  const lead = definitions[0] as AgentDefinition;
  return Object.freeze({
    manifest,
    lead,
    persona: personaOverrideOf(lead),
    members: Object.freeze(definitions.slice(1)),
  });
}

/** 一位成员 → 一份专家配置。基础工具取部署缺省，agent 声明并入可选需求。 */
function configOf(definition: AgentDefinition, defaults: ExpertPackageDefaults): ExpertConfig {
  const required = new Set(defaults.tools);
  const optionalTools = [
    ...new Set([...(defaults.optionalTools ?? []), ...definition.tools]),
  ].filter((tool) => !required.has(tool));
  return {
    name: definition.name,
    description: definition.description,
    tools: defaults.tools,
    ...(optionalTools.length === 0 ? {} : { optionalTools: Object.freeze(optionalTools) }),
    ...(defaults.tier === undefined ? {} : { tier: defaults.tier }),
    ...(defaults.mode === undefined ? {} : { mode: defaults.mode }),
  };
}

/**
 * 这个包里**派得出去的那些人**：成员总在里面，主 agent 只有单专家包才在。
 *
 * 两种包的分界不是形式：
 *
 *  - **专家团**的主理人刻意不进来。它是「被召唤的那一位」，走
 *    `AgentConfig.expert.definition` 那条路；放进来的话，一个团队的主理人会同时是
 *    一个派得动的子代理，而团章里「成员不许派子代理」那条规矩当场没有对象。
 *  - **单专家包**里没有团章、也没有成员，那一位就是这个包的全部。把它一并排除掉的
 *    结果是这个包**一个执行者都不贡献**——它的正文在召唤做出来之前一次都到不了模型，
 *    而随仓预制的 15 个包里有 12 个是这个形状。
 */
function dispatchableOf(roster: ExpertPackageRoster): readonly AgentDefinition[] {
  return roster.manifest.kind === 'agent' ? [roster.lead, ...roster.members] : roster.members;
}

/**
 * 派得出去的那些人的**正文**，按名字索引。
 *
 * 为什么另有一条路而不是塞进 `ExpertSource`：那一侧的契约是吐一份 `ExpertConfig`
 * 文本，而 `ExpertConfig` 上**没有正文这一栏**、也不该有（`types.ts` 开头那句
 * 「配置是数据，不是代码……不声明『怎么做』，后者是提示词正文的事」）。往那份可移植
 * 数据里加一栏人格，等于让任何能往 `<ws>/experts/` 放一个 json 的人改写提示词。
 *
 * 于是正文走这条并行的道，**只由包提供、只到组合根为止**，由组合根按名字交给
 * `AgentConfig.expert.definition`。名单与本表**必须是同一批人**（都取
 * `dispatchableOf`）：一边有一边没有的那一位，派出去时静静地用了宿主的人格。
 */
export function expertPackageDefinitions(
  roster: ExpertPackageRoster,
): ReadonlyMap<ExpertName, AgentDefinition> {
  return new Map(dispatchableOf(roster).map((one) => [one.name, one]));
}

/**
 * 这个包贡献的**专家来源**：`dispatchableOf` 点出来的那些人，一人一条。
 *
 * **序列化发生在构造时，不是每次 `load` 时**：这样一份表达不出来的配置（空白名单）
 * 在装配那一刻就炸，而不是等到模型第一次去派人。
 */
export function expertPackageSource(
  roster: ExpertPackageRoster,
  defaults: ExpertPackageDefaults,
): ExpertSource {
  const texts = new Map<ExpertName, string>(
    dispatchableOf(roster).map((one) => [one.name, serializeExpertConfig(configOf(one, defaults))]),
  );
  const names = Object.freeze([...texts.keys()]);
  return Object.freeze({
    async load(name: ExpertName): Promise<string | null> {
      return texts.get(name) ?? null;
    },
    async list(): Promise<readonly ExpertName[]> {
      return names;
    },
  });
}
