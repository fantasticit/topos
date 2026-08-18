/**
 * 约定输出目录的收录（design D1）。
 *
 * 两处口径是这条路径的全部要害：
 *
 *  1. **轮次结束时扫描，不是文件写入时监听。** 写到一半的文件不该被当成交付物：
 *     监听式收录会在模型刚打开文件、内容只写了三分之一时就把它快照下来，
 *     而快照是不可变的——那个残缺版本会永远躺在资料库里，且看上去和成品一模一样。
 *     扫描发生在轮次末，此时模型已经交还了控制权，写入这件事早已结束。
 *  2. **不看后缀。** 目录里的每一个普通文件都是交付物，`.parquet`、`.pptx`、
 *     `.whatever` 一视同仁。后缀白名单会把一个不常见格式的成品静默丢掉，
 *     而漏收比误收更难被发现——没人会去找一个从未出现过的东西。
 *
 * 收录不是「把工作区所有文件都收进来」：只有**这个目录**里的东西才是交付物，
 * 临时脚本、依赖目录与日志留在工作区别处，一个都不进资料库。
 */
import path from 'node:path';

import { digestOf } from './digest.js';
import type { ArtifactFs } from './ports.js';
import type { PublishArtifactInput } from './publish.js';
import { resolveAutoSupersedes } from './version.js';
import type { Artifact, ArtifactId, ArtifactOrigin } from './types.js';

/**
 * 约定输出目录的名字，相对工作区根。
 *
 * 单一个约定目录而不是一组：多一个可选位置就多一次「我该写哪儿」的猜测，
 * 而猜错的后果是交付物没进资料库，且没有任何提示。
 */
// 名字的家在 `protocol/paths.ts`（三个目录名同住一处）；这里只是把它摆在
// 收录器旁边，方便消费者顺手拿到。**不许在这里另写一份字面量。**
export { DEFAULT_OUTPUT_DIRNAME } from '../protocol/paths.js';

/**
 * 收录只需要资料库的两件事：知道已经有什么、把新的发布进去。
 *
 * 写成本地的结构化端口而不是 import 资料库：`src/library/` 反过来要用本目录的
 * 发布与版本链，直接依赖就成环。端口按消费者需要裁剪，这与 `ScopeDocStore` 同规矩。
 */
export interface CollectorLibrary {
  publish(input: PublishArtifactInput): Promise<Artifact>;
  /** 已有的产物条目，按创建顺序；必须**包含历史版本与墓碑**，否则自动串链会串错。 */
  search(query: {
    readonly includeHistory: true;
    readonly includeCleaned: true;
  }): Promise<readonly { readonly artifact: Artifact; readonly status: string }[]>;
}

export interface CollectOutputInput {
  readonly library: CollectorLibrary;
  readonly fs: ArtifactFs;
  /** 约定输出目录的**绝对路径**（已在工作区内）。目录不存在即收录到零个。 */
  readonly dir: string;
  /** 本次收录的溯源，`via` 由本模块填成 `output-dir`。 */
  readonly origin: Omit<ArtifactOrigin, 'via'>;
  readonly labels?: readonly string[] | undefined;
}

export interface CollectedArtifact {
  readonly artifact: Artifact;
  /** 是否串上了同会话同名的上一版。 */
  readonly supersededPrevious: boolean;
}

/** 名称即相对输出目录的路径，统一用 `/`：层级是有意义的，`report/2024/q1.csv` 不该被压平。 */
function nameOf(dir: string, file: string): string {
  return path.relative(dir, file).replaceAll('\\', '/');
}

/**
 * 扫描一次约定输出目录，把其中的文件收录成产物。
 *
 * **内容没变的文件不产生新版本**：轮次每结束一次就扫一次，若不比对摘要，
 * 一个安静躺着的成品会在十轮之后变成十一个互相取代的版本。比对的是摘要而不是
 * 时间戳——`touch` 一下不该产出新版本，而内容真变了却保持时间戳的写法也存在。
 * 名字不同但摘要相同也不收录：显式发布用人读的名字、目录收录再用文件名，会把
 * 同一份东西并排成两条。
 */
export async function collectOutputDir(
  input: CollectOutputInput,
): Promise<readonly CollectedArtifact[]> {
  const files = await input.fs.listFiles(input.dir);
  if (files.length === 0) {
    return [];
  }
  const existing = await input.library.search({ includeHistory: true, includeCleaned: true });
  const known: Artifact[] = existing.map((entry) => entry.artifact);
  const cleaned = new Set<ArtifactId>(
    existing.filter((entry) => entry.status === 'cleaned').map((entry) => entry.artifact.id),
  );

  const collected: CollectedArtifact[] = [];
  for (const file of files) {
    const name = nameOf(input.dir, file.path);
    const content = await input.fs.readBytes(file.path);
    const digest = await digestOf(content);
    const already =
      known.find(
        (artifact) =>
          artifact.origin.sessionId === input.origin.sessionId &&
          artifact.digest === digest &&
          !cleaned.has(artifact.id),
      ) !== undefined;
    if (already) {
      continue;
    }
    const previousId = resolveAutoSupersedes({
      artifacts: known,
      name,
      sessionId: input.origin.sessionId,
    });
    const artifact = await input.library.publish({
      content,
      name,
      origin: { ...input.origin, via: 'output-dir' },
      ...(input.labels === undefined ? {} : { labels: input.labels }),
      ...(previousId === undefined ? {} : { supersedes: previousId }),
    });
    known.push(artifact);
    collected.push({ artifact, supersededPrevious: previousId !== undefined });
  }
  return collected;
}
