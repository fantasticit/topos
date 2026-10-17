/**
 * `ExpertSource` 的 Node 实现：专家配置来自 `<workspace>/experts/<name>.json`。
 *
 * 与本层其余适配器同规矩——只做最薄的转接，**不解析、不校验**。校验留在
 * `src/expert/parse.ts`：换成从数据库或插件清单取专家时，那一份一行都不用改。
 *
 * 两处例外看起来像判定，必须说明：
 *
 *  1. **名字要过安全片段校验。** 一个没被拦住的 `../../` 会让「按名取专家」
 *     变成「按路径读任意文件」，而专家名可能来自模型的一次工具调用。校验直接
 *     复用 `src/scope/paths.ts` 那一份实现，不在这里另写——两套路径判定必然漂移。
 *  2. **目录不存在返回空表 / null，而不是抛错。** 「这个工作区还没有专家」是
 *     **正常状态**；抛错只会让一个新建的工作区连一次任务都跑不起来。真正的
 *     fail-closed 在上一层：拿不到配置就没有专家，而不是拿到一个默认专家。
 *
 * `save` 是后来补的（为插件的「新建专家」工具），规矩与成员组来源那一侧一字不差：不解析、
 * 不校验内容，名字非法**抛**而不是改一改再写，写入走同一份原子替换。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { ExpertError, type ExpertName, type ExpertSource } from '../expert/types.js';
import { isSafePathSegment } from '../scope/paths.js';
import { writeFileAtomic } from '../store/local/atomic-write.js';

/** 专家配置的固定扩展名（design 的 AGENT_HOME 布局：`experts/<name>.json`）。 */
export const EXPERT_FILE_EXTENSION = '.json';

export interface NodeExpertSourceOptions {
  /** 专家目录，通常是 `WorkspacePaths.experts`。 */
  readonly dir: string;
}

export function createNodeExpertSource(options: NodeExpertSourceOptions): ExpertSource {
  return Object.freeze({
    async load(name: ExpertName): Promise<string | null> {
      if (!isSafePathSegment(name)) {
        return null;
      }
      try {
        return await readFile(path.join(options.dir, `${name}${EXPERT_FILE_EXTENSION}`), 'utf8');
      } catch {
        // 「没有这个专家」与「这份配置读不出来」在调用方那一侧的处置是同一个：
        // 报 `expert-not-found` 并给出可选项。区分二者要多一种失败形态，
        // 而没有任何调用方能拿它做出不同的决定。
        return null;
      }
    },

    async list(): Promise<readonly ExpertName[]> {
      let entries;
      try {
        entries = await readdir(options.dir, { withFileTypes: true });
      } catch {
        return [];
      }
      return entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(EXPERT_FILE_EXTENSION))
        .map((entry) => entry.name.slice(0, -EXPERT_FILE_EXTENSION.length))
        .filter((name) => isSafePathSegment(name))
        .sort();
    },

    /**
     * 落一份专家配置的文本。**不解析、不校验内容**——合不合法由 `expert/parse.ts` 判。
     *
     * 非法名字**抛错**，与 `load` 的返回 `null` 相反：那两处的正确兜底方向本来就不同。
     * "这个专家不存在"是一种正常答案；"我把你要的名字改了改然后写了"不是。
     *
     * 写入走与 `DocStore` 同一份原子替换（成员组来源那一侧一字不差）：截断式覆写在
     * 进程被杀时会留下半截文件，而一份半截的专家配置意味着解析失败——用它的那个
     * 派生运行或成员当场起不来。
     */
    async save(name: ExpertName, text: string): Promise<void> {
      if (!isSafePathSegment(name)) {
        throw new ExpertError(
          'expert-invalid',
          `专家名 ${JSON.stringify(name)} 不合法：不得含路径分隔符或首尾空白——` +
            `一个没被拦住的 ../ 在写这一侧是覆盖任意文件，不只是读到它`,
        );
      }
      await writeFileAtomic(path.join(options.dir, `${name}${EXPERT_FILE_EXTENSION}`), text);
    },
  });
}
