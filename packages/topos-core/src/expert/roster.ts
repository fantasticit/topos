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
 * ## 工具面由部署给，清单里没有、也不该有这一栏
 *
 * `ExpertConfig.tools` 是**白名单**，而这份清单可以来自插件、来自专家市场。能在数据
 * 里写下自己的工具面，等于白名单不存在——与 `agent-file.ts` 拒收 `tools:` /
 * `ExpertConfig.mode` 拒收 `danger-full-access` 是同一条。因此 `ExpertPackageDefaults`
 * 是**必填参数**而不是一个有缺省的可选项：做成可选、缺省给一份"安全的"工具面，
 * 就等于 core 替每一次部署做了这个决定，而没有任何一处说得出它是在哪儿做的。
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
 * 一栏都不来自清单，理由见文件头。`tools` 必填且不许为空——一个一个工具都没有的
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

/** 一位成员 → 一份专家配置。描述取自定义（**模型面**），工具面取自部署缺省。 */
function configOf(definition: AgentDefinition, defaults: ExpertPackageDefaults): ExpertConfig {
  return {
    name: definition.name,
    description: definition.description,
    tools: defaults.tools,
    ...(defaults.optionalTools === undefined ? {} : { optionalTools: defaults.optionalTools }),
    ...(defaults.tier === undefined ? {} : { tier: defaults.tier }),
    ...(defaults.mode === undefined ? {} : { mode: defaults.mode }),
  };
}

/**
 * 这个包贡献的**专家来源**：成员一个一条，主 agent 不在里面。
 *
 * 主 agent 刻意不进来：它是「被召唤的那一位」，走的是 `AgentConfig.expert.definition`
 * 那条路。放进来的话，一个团队的主理人会同时是一个派得动的子代理，而团章里
 * 「成员不许派子代理」那条规矩当场没有对象。
 *
 * **序列化发生在构造时，不是每次 `load` 时**：这样一份表达不出来的配置（空白名单）
 * 在装配那一刻就炸，而不是等到模型第一次去派人。
 */
export function expertPackageSource(
  roster: ExpertPackageRoster,
  defaults: ExpertPackageDefaults,
): ExpertSource {
  const texts = new Map<ExpertName, string>(
    roster.members.map((one) => [one.name, serializeExpertConfig(configOf(one, defaults))]),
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
