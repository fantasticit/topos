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
 *
 * **这里曾经有过第三条：一道体量闸门（超过 200 份整批不收）。它被撤掉了**，裁决与代价
 * 写在 `openspec/changes/topos-artifact-collect-guard/design.md` 的 D1–D3b。撤的理由是它
 * 会把一次合法的大交付整批拒收，而用户拿不到任何东西；留下的代价也写在那里，一句话：
 * 交付目录里躺着什么，资料库和对象库就照单全收多大——**别在这里重新发明它**，要治先去
 * 读那份 change 的「已知口子」。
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
export { DEFAULT_OUTPUT_DIRNAME } from '@topos/core/protocol';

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
    /*
     * **「这份内容收过没有」不问是谁收的。**
     *
     * 这里曾经加过一句 `origin.sessionId === input.origin.sessionId`。而 `out/` 是
     * **工作区级**的目录（`composition/agent.ts` 用 `workspace.scope.root` 拼出来），
     * 同一个工作区里的每个会话扫的都是同一个目录。带上会话判据之后，开第二个会话、
     * 随便说一句话，它那一轮结束就把上一个会话留在目录里的**每一个文件**当成新产物
     * 重发一遍：转录里冒出别人的产物，资料库条目数按会话数翻倍。实测原话：
     * 「我发起了两个任务，在任务 b 里看到了任务 a 的产物报告」「out 里只有 4 份文件，
     * 但是资料库里显示了 6 份」。
     *
     * 内容寻址的库天然是工作区级的，因此这个问题也只能在工作区级上问。**会话是
     * 「这一版取代谁」的作用域，不是「这份东西存在没有」的作用域**——前一条留在
     * `resolveAutoSupersedes` 里，一个字没动。
     *
     * **后来又有一次报告长得几乎一样，但不是同一件事**，别把两者混在一起：
     * 「任务 a 发起了多个子代理，这时候我发起了新的任务 b，任务 b 里显示了任务 a
     * 子代理的产物」。那一次库里没有重复条目，错的是**哪一次运行把它宣告出去**，
     * 根因在接线（收录器挂在进程级总线上却不看是谁的轮次终止），修在
     * `composition/agent.ts` 的 `attachOutputCollector`。本处这条判据一个字没动——
     * 往这里加会话判据只会把上面那个 bug 原样复活。
     */
    const already =
      known.find((artifact) => artifact.digest === digest && !cleaned.has(artifact.id)) !==
      undefined;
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
