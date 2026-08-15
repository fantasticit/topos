/**
 * `PluginPackageSource` 的 Node 实现：包描述来自 `<plugins>/<dir>/package.json`。
 *
 * 与本层其余适配器同规矩——只做最薄的转接，**不解析、不校验**。校验留在
 * `src/plugin/manifest.ts`：换成从注册表或数据库取插件时，那一份一行都不用改。
 *
 * 这里只读 `package.json` 一个文件，**永远不碰插件声明的入口**。清单驱动的整个
 * 意义是"在跑它之前就知道它要什么"；这一层若为了拿点元数据 `import` 一下入口，
 * 那句话当场作废，而且作废得毫无痕迹。
 *
 * 两处看起来像判定、必须说明的例外：
 *
 *  1. **目录名要过安全片段校验。** 一个没被拦住的 `../../` 会让「按名取插件」
 *     变成「按路径读任意文件」。校验复用 `src/scope/paths.ts` 那一份实现，
 *     不在这里另写——两套路径判定必然漂移。
 *  2. **目录不存在返回空表 / null，而不是抛错。** 「这台机器上还没装插件」是
 *     **正常状态**。真正的 fail-closed 在上一层：读不到清单就没有这个插件，
 *     而不是得到一份空清单（那等于一个不声明任何限制的插件）。
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import type { PluginPackageSource } from '../plugin/manifest.js';
import { isSafePathSegment } from '../scope/paths.js';

/** 包描述的固定文件名。 */
export const PLUGIN_PACKAGE_FILE = 'package.json';

export interface NodePluginSourceOptions {
  /** 插件根目录，其下每个子目录是一个已装插件。 */
  readonly dir: string;
}

async function isFile(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isFile();
  } catch {
    return false;
  }
}

export function createNodePluginSource(options: NodePluginSourceOptions): PluginPackageSource {
  return Object.freeze({
    async read(name: string): Promise<string | null> {
      if (!isSafePathSegment(name)) {
        return null;
      }
      try {
        return await readFile(path.join(options.dir, name, PLUGIN_PACKAGE_FILE), 'utf8');
      } catch {
        // 「没装这个插件」与「这份包描述读不出来」在调用方那一侧的处置是同一个：
        // 它不可用。区分二者要多一种失败形态，而没有调用方能拿它做出不同的决定。
        // 注意这**不是**在吞清单损坏——文本读到了就一定会交给解析器去炸。
        return null;
      }
    },

    async list(): Promise<readonly string[]> {
      let entries;
      try {
        entries = await readdir(options.dir, { withFileTypes: true });
      } catch {
        return [];
      }
      const names = await Promise.all(
        entries.map(async (entry) =>
          entry.isDirectory() &&
          isSafePathSegment(entry.name) &&
          (await isFile(path.join(options.dir, entry.name, PLUGIN_PACKAGE_FILE)))
            ? [entry.name]
            : [],
        ),
      );
      // 排序过：列表进审批界面与错误信息，顺序随文件系统变会让两次运行看起来不一样。
      return names.flat().sort();
    },
  });
}
