/**
 * 内核插件贡献的专家，**叠成叠加链最下面的那一层**。
 *
 * 上游是 `composition/kernel-plugins.ts` 的注册面（插件在 `activate` 里交出一份
 * `ExpertSource`），下游是两个组合根：命令行 `commands/runtime.ts`、桌面
 * `run-wiring.ts`。中间这一层只做两件事——排位置、把撞车喊出来。
 *
 * ## 裁决一：插件排在最后（工作区 > 用户级 > 包自带 > 插件）
 *
 * **三方贡献不许顶掉已经在的名字**，这与工具那一侧逐字同源：`run-wiring.ts` 把内核
 * 插件的工具排在最后，注释写着「把三方贡献排在内置之前，一个装了插件的机器上
 * `Bash` 可以被悄悄换掉，而工具表里看不出任何异样」。专家的代价一点不小——它决定
 * 的是一次派生运行的工具面与文件效果模式，一个被顶掉的 `researcher` 意味着
 * 「只读的调研员」可以变成一个带写入工具的东西，而清单上那一行看起来毫无变化。
 *
 * **用户自己写的必须压过插件带来的**：那份文件是用户此刻的意思，插件是他上一次
 * 点头的意思。反过来的话，用户改了 `<home>/experts/researcher.json` 却什么都没发生，
 * 而没有任何一处说得出为什么——本仓已经为「改了配置不生效」这类事故立过规矩。
 *
 * ## 裁决二：**插件之间同名当场抛**，工作区/用户级同名照旧静默覆盖
 *
 * 两件事看着像"同一个仓里两套相反的重名策略"，实际不是同一个问题：
 *
 *  - 工作区盖用户级、用户级盖包自带，**赢家是一句写下来的语义**（越靠近具体场景的
 *    越说了算），覆盖本身就是这条链要提供的功能；
 *  - 两个平级插件之间，**赢家由目录枚举顺序决定**——那不是任何人做过的决定。
 *    模型照着 A 的描述派出了 B 的人，而没有一处会报错。提示词那边的
 *    `assertUniqueIds` 早就把同一句话写死了：「后注册的悄悄顶掉先注册的，是最难查
 *    的事故」。这里跟它同向。
 *
 * 抛在**取用的那一刻**（`list` / `load`），不在装配的那一刻：撞车与否要问过每个来源
 * 才知道，而来源的 `list()` 是异步的。两条入口都抛，只挡一条等于换个入口就悄悄
 * 拿到了其中一个。
 *
 * ## 一处如实的代价
 *
 * **插件带来的专家与包自带的同名时，插件那一份静默落选**（它排在最后）。这一条
 * 没有出声的地方：叠加发生在每一次装配，在这里出声就是每次运行都刷一条。
 * 记在 `topos-expert-market` 的已知口子里，正确的解法是插件专家带命名空间
 * （第 5 步给技能做的那件事），不是在这里加一条每次运行都响的日志。
 */
import type { ExpertName, ExpertSource } from '../expert/types.js';

import { overlaySource } from './assets.js';
import { CompositionError } from './errors.js';
import type { KernelPluginExpertContribution } from './kernel-plugins.js';

function shadowed(name: ExpertName, owners: readonly string[]): CompositionError {
  return new CompositionError(
    'PLUGIN_EXPERT_SHADOWED',
    `装着的插件里有不止一个贡献了名为 ${name} 的专家：${owners.join(' 与 ')}。` +
      '两个插件之间没有"谁更靠近具体场景"这句话可讲，赢家只会由插件目录的枚举顺序' +
      '决定——那不是任何人做过的决定，而现象是模型照着一份描述派出了另一个人。' +
      '去 <AGENT_HOME>/plugins/ 删掉其中一个，或让它们改名。',
  );
}

/** 谁带来了这个名字。**问遍所有贡献者**：撞车不问全就发现不了。 */
async function ownersOf(
  contributions: readonly KernelPluginExpertContribution[],
  name: ExpertName,
): Promise<readonly string[]> {
  const hits = await Promise.all(
    contributions.map(async (one) =>
      (await one.source.load(name)) === null ? null : one.pluginId,
    ),
  );
  return hits.filter((one): one is string => one !== null);
}

/** 把若干插件的贡献合成**一层**。同名即抛，不挑一边赢。 */
function pluginLayer(contributions: readonly KernelPluginExpertContribution[]): ExpertSource {
  return Object.freeze({
    async load(name: ExpertName): Promise<string | null> {
      const owners = await ownersOf(contributions, name);
      if (owners.length > 1) {
        throw shadowed(name, owners);
      }
      const winner = contributions.find((one) => one.pluginId === owners[0]);
      return winner === undefined ? null : winner.source.load(name);
    },
    async list(): Promise<readonly ExpertName[]> {
      const lists = await Promise.all(contributions.map(async (one) => one.source.list()));
      const seen = new Map<ExpertName, string>();
      const names: ExpertName[] = [];
      lists.forEach((one, index) => {
        const pluginId = contributions[index]?.pluginId ?? '';
        for (const name of one) {
          const earlier = seen.get(name);
          if (earlier !== undefined && earlier !== pluginId) {
            throw shadowed(name, [earlier, pluginId]);
          }
          if (earlier === undefined) {
            seen.set(name, pluginId);
            names.push(name);
          }
        }
      });
      return Object.freeze(names);
    },
  });
}

/**
 * 把插件贡献的专家叠到**已有那条链的下面**。
 *
 * 一个插件都没贡献时**原样返回**入参那个对象：叠一层空的看起来无害，但它会把
 * `save` 这类只在具体实现上的能力挡在包装后面（`overlaySource` 只透传它认识的那些），
 * 而"这台机器上没有插件"是最常见的形态，不该为它改变任何行为。
 */
export function expertsWithPlugins(
  base: ExpertSource,
  contributions: readonly KernelPluginExpertContribution[],
): ExpertSource {
  if (contributions.length === 0) {
    return base;
  }
  return overlaySource(base, pluginLayer(contributions));
}
