/**
 * 专家包的 Node 侧：一个包目录 → 它的名册（`<root>/expert.json` + `<agentsDir>/*.md`）。
 *
 * 与本层其余适配器同规矩：**只做与磁盘有关的那部分**，判定全在 `expert/package.ts`
 * 与 `expert/roster.ts`——换成从压缩包、从远端取一个专家包时，那两份一行都不用改。
 *
 * 两处看起来像判定的地方必须说明：
 *
 *  1. **没有 `expert.json` 返回 `null`，不是错误。** `<home>/plugins/` 下绝大多数
 *     包不是专家包，把"它不是专家包"报成"它坏了"，等于每次启动都为它们各留一条
 *     指向虚空的错误痕——与清单解析那边 `not-kernel-plugin` 单独一个码是同一条。
 *  2. **有 `expert.json` 但读不出来就抛。** 这时它明确自称是一个专家包，而一份坏掉
 *     的清单静默退化成"什么都没声明"，多出来的执行者与扩展数据就都没有被任何人批准过。
 *
 * **只读被点名的那几份文件**：`rosterOf` 给出路径，这里逐个去取。目录里那份没被
 * 声明的草稿一个字节都不读（判据与理由见 `expert/roster.ts` 的文件头）。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  EXPERT_PACKAGE_FILE,
  agentFileOf,
  parseExpertPackage,
  rosterOf,
  type ExpertPackageManifest,
} from '../expert/package.js';
import { loadExpertRoster, type ExpertPackageRoster } from '../expert/roster.js';

export interface NodeExpertPackage {
  /** 包根的绝对路径。插件扩展目录相对它解析。 */
  readonly root: string;
  readonly manifest: ExpertPackageManifest;
  readonly roster: ExpertPackageRoster;
}

export type ExpertPackageManifestTransform = (
  source: string,
  text: string,
) => string | Promise<string>;

async function readIfPresent(target: string): Promise<string | null> {
  try {
    return await readFile(target, 'utf8');
  } catch {
    return null;
  }
}

/**
 * 读一个包目录里的专家包。**不是专家包就返回 `null`。**
 *
 * 清单路径用**包内的相对写法**交给解析器（`<root>/expert.json`），因为它会原样出现
 * 在错误信息与 `system.prompt` 事件的归因里——排障的人要能凭它找到磁盘上那个文件。
 */
export async function readExpertPackage(
  root: string,
  transformManifest?: ExpertPackageManifestTransform,
): Promise<NodeExpertPackage | null> {
  const manifestPath = path.join(root, EXPERT_PACKAGE_FILE);
  const text = await readIfPresent(manifestPath);
  if (text === null) {
    return null;
  }
  const manifest = parseExpertPackage(
    manifestPath,
    transformManifest === undefined ? text : await transformManifest(manifestPath, text),
  );
  const files = new Map<string, string>();
  await Promise.all(
    rosterOf(manifest).map(async (name) => {
      const relative = agentFileOf(manifest, name);
      const body = await readIfPresent(path.join(root, ...relative.split('/')));
      if (body !== null) {
        files.set(relative, body);
      }
    }),
  );
  // 缺文件不在这里报：`loadExpertRoster` 那一句已经说清了「点了名就必须有定义」，
  // 判两遍必然漂移，而这一条漂松的后果是一个团队静默少一个成员。
  return Object.freeze({
    root,
    manifest,
    roster: loadExpertRoster(manifest, (relative) => files.get(relative) ?? null),
  });
}
