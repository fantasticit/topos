/**
 * **专家包 → 这次装配真正装上的东西**（`topos-expert-market` 第 4、5 步的接线处）。
 *
 * 上游是组合根自己的专家包来源（随仓预制包或宿主注入的包根），下游是两个组合根。
 * 这一层只做一件事：对**组合根交进来**的那些包，问一句「你带专家吗」，
 * 带的话把名册读出来。它不做发现：去哪儿找包是组合根的装配决定（design §23.2）。
 *
 * ## 坏一个不让其余从列表上消失
 *
 * 一个包的 `expert.json` 坏了，只有它自己不算数，**且留一条痕**。静默跳过等于这个
 * 专家从此人间蒸发，而用户以为他装上了；整批一起拒则是让一份手滑毁掉一台机器上的
 * 全部专家。
 */
import {
  readExpertPackage,
  type ExpertPackageManifestTransform,
  type NodeExpertPackage,
} from '../node/expert-package.js';
import {
  expertPackageDefinitions,
  expertPackageSource,
  type ExpertPackageDefaults,
  type ExpertPackageRoster,
} from '../expert/roster.js';
import type { AgentDefinition } from '../expert/agent-file.js';
import type { ExpertName, ExpertSource } from '../expert/types.js';
import type { PluginId } from '../plugin/types.js';

/**
 * 一次专家贡献，**记在贡献它的那个包名下**。组合根拿它去叠链（`expertsWithPlugins`）。
 *
 * 记名字不是为了好看：两个包带来同名专家时，用户要做的动作是**去掉其中一个包**，
 * 而"有人撞了"这句话指不出该去掉哪个。
 */
export interface PackagedExpertContribution {
  readonly pluginId: PluginId;
  readonly source: ExpertSource;
}

/** 一个装起来了的专家包，**记在贡献者名下**（撞车时才说得出该删哪个包）。 */
export interface LoadedExpertPackage extends NodeExpertPackage {
  readonly pluginId: PluginId;
}

/** 一个没能读出来的专家包。**列出来**：看不见就修不动。 */
export interface RejectedExpertPackage {
  readonly pluginId: PluginId;
  readonly reason: string;
}

export interface ExpertPackageCollection {
  readonly packages: readonly LoadedExpertPackage[];
  /**
   * 直接叠进专家链的那一份（`expertsWithPlugins`）。
   *
   * **只有成员进得来**，主 agent 不在里面：它是被召唤的那一位，走
   * `AgentConfig.expert.definition` 那条路（理由在 `expert/roster.ts`）。
   */
  readonly expertSources: readonly PackagedExpertContribution[];
  readonly rejected: readonly RejectedExpertPackage[];
}

export interface CollectExpertPackagesOptions {
  /** 组合根交进来的那些包：id + 包根。 */
  readonly packages: readonly { readonly id: PluginId; readonly root: string }[];
  /** 成员在这台机器上的工具面。**部署级决定**，清单里没有这一栏（`expert/roster.ts`）。 */
  readonly defaults: ExpertPackageDefaults;
  /** 插件拥有的旧字段只在 core 严格解析前迁移；core 不解释字段语义。 */
  readonly transformManifest?: ExpertPackageManifestTransform | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 一批包 → **一张「专家名 → 它自己的正文」的表**，交给组合根填进
 * `AgentConfig.expert.definition`。
 *
 * 为什么正文不跟着 `ExpertSource` 一起走：那一侧的契约是吐一份 `ExpertConfig` 文本，
 * 而 `ExpertConfig` 上没有正文这一栏、也不该有（`expert/types.ts` 开头那条：配置是
 * 数据不是代码，「怎么做」是提示词正文的事）。往那份可移植数据里加一栏人格，等于让
 * 任何能往 `<ws>/experts/` 放一个 json 的人改写提示词。
 *
 * **撞名时先来的赢**，且这与 `expertsWithPlugins` 那一侧不矛盾：那边一撞就抛
 * （`PLUGIN_EXPERT_SHADOWED`），也就是说真撞上时这张表根本轮不到被用；这里的顺序
 * 只是为了不让"取到哪一份"变成一件由 `Map` 的插入语义偷偷决定、而谁都说不出口的事。
 */
export function expertDefinitionsOf(
  packages: readonly { readonly roster: ExpertPackageRoster }[],
): ReadonlyMap<ExpertName, AgentDefinition> {
  const merged = new Map<ExpertName, AgentDefinition>();
  for (const one of packages) {
    for (const [name, definition] of expertPackageDefinitions(one.roster)) {
      if (!merged.has(name)) {
        merged.set(name, definition);
      }
    }
  }
  return merged;
}

/** 问一遍「你带专家吗」。不带的返回 `null`，那是绝大多数包的正常状态。 */
export async function collectExpertPackages(
  options: CollectExpertPackagesOptions,
): Promise<ExpertPackageCollection> {
  const read = await Promise.all(
    options.packages.map(async (one) => {
      try {
        const found = await readExpertPackage(one.root, options.transformManifest);
        return found === null ? null : { ...found, pluginId: one.id };
      } catch (error) {
        return { pluginId: one.id, reason: messageOf(error) };
      }
    }),
  );
  const packages = read.filter(
    (one): one is LoadedExpertPackage => one !== null && 'roster' in one,
  );
  return Object.freeze({
    packages: Object.freeze(packages),
    expertSources: Object.freeze(
      packages.map((one) => ({
        pluginId: one.pluginId,
        source: expertPackageSource(one.roster, options.defaults),
      })),
    ),
    rejected: Object.freeze(
      read.filter((one): one is RejectedExpertPackage => one !== null && 'reason' in one),
    ),
  });
}
