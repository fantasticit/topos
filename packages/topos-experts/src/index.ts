/**
 * **随仓预制的专家与专家团**：15 个专家包的资产，加上把它们读出来的那一个函数。
 *
 * ## 为什么它们不走 `<home>/plugins/` 那条授信路
 *
 * `collectExpertPackages` 今天只问「这一轮真的装起来了的那些包」，而那条链的前提是
 * **这些字节是用户从外面放进来的第三方代码**——授信账本回答的正是「它们该不该被
 * 加载」。随仓发布的资产不在那个问题域里，三条理由：
 *
 *  1. **同一批字节不能有两个答案。** `@topos/core/assets/experts/*.json`（8 份内置
 *     专家）今天就随包发布、一处都不记账。给这一批另立一本账，等于对性质完全相同的
 *     东西给出相反的处置。（写下这条时还有第二个例子——`@topos/plugin-team` 的三份
 *     `TEAM.md`。它们已在已知口子 ⑭ 那一刀里退役，那个包的 `files` 现在只有 `dist`
 *     与 `prompts`。**例子少一个，理由不变。**）
 *  2. **账本的物理前提在这里不成立。** 那本账防的是「模型或别人往 `.topos` 下放了
 *     一个目录」（`plugin/types.ts` 那段裁决说的是这条真实的路）。本包的 `assets/`
 *     在安装包里，改它要先改安装——到那一步授信早已失守。
 *  3. **它们不进插件加载链**——加载器不 `import()` 它们，也不跑它们的任何一行；
 *     `collectExpertPackages` 挂在插件链上的理由是「那些包的代码要被 import」，
 *     这一条对它们不成立。**但它们不是纯数据**：`assets/` 下有 248 个可执行源文件
 *     （91 `.py` / 21 `.js` / 16 `.sh` / 117 `.cs` / 3 `.ps1`），技能正文逐条点名
 *     它们，由**模型**经 `Bash` 跑起来，管得住它的只有那一次运行的沙箱档——本模块
 *     这条路一道闸都没有多加。**这是一笔明知的代价**，摊开写在
 *     `openspec/changes/topos-expert-market/proposal.md` 的「随仓分发的可执行内容」。
 *
 * **这条路的边界写死在下面那个常量上**：它只读本包的 `assets/`，**收不了任何
 * 调用方给的路径**。能指路径就等于给授信开了一扇通用后门，而后门的现象是"不响"。
 *
 * ## 它们仍然经过所有内容闸
 *
 * 清单过 `parseExpertPackage`（闭集二十三键）、正文过 `parseAgentDefinition`
 * （闭集六键、正文不许为空）、工具面由**部署**给（`ExpertPackageDefaults`，清单里
 * 没有这一栏）、模式仍走 `read-only` 缺省。免掉的只有"这些字节是谁放的"那一问。
 *
 * ## 这一批是照抄来的，不是重写的
 *
 * 出处、抄了什么、三条不抄什么，写在
 * `openspec/changes/topos-expert-market/proposal.md` 的「出处与授权」一节。
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  collectExpertPackages,
  type ExpertPackageCollection,
  type ExpertPackageDefaults,
} from '@topos/core';

/**
 * 预制专家包的根目录。**唯一入口，写死**——见文件头最后一条。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `assets/`。目录随包发布（`package.json` 的 `files` 含它）——
 * **不进 files 就等于装了包却一个专家都没有**，而那不会报错，只会让清单是空的。
 */
export const BUILTIN_EXPERT_PACKAGES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'assets',
);

/**
 * 读出随仓预制的那批专家包。
 *
 * **目录名即包 id**：它此后是自带技能的命名空间前缀（`<id>/<技能名>`），也是撞名时
 * 「该删哪个包」的答案。它必须与清单里的 `name` 一致，有一条用例逐个咬住——两处
 * 说法一分家，同一个包在技能页上叫一个名字、在专家链上叫另一个。
 *
 * **坏一个不让其余从列表上消失**（`collectExpertPackages` 的既有裁决）：读不出来的
 * 那个进 `rejected`，调用方要把它摆出来，看不见就修不动。
 */
export async function builtinExpertPackages(
  defaults: ExpertPackageDefaults,
): Promise<ExpertPackageCollection> {
  const entries = await readdir(BUILTIN_EXPERT_PACKAGES_DIR, { withFileTypes: true });
  return collectExpertPackages({
    packages: entries
      .filter((one) => one.isDirectory())
      .map((one) => ({ id: one.name, root: path.join(BUILTIN_EXPERT_PACKAGES_DIR, one.name) })),
    defaults,
  });
}
