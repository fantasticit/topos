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
 * **第三条曾经是「超过 200 份整批不收」，那一道已被撤销**（裁决在
 * `openspec/changes/topos-artifact-collect-guard/design.md` 的 D1–D3b）：它会把一次合法的
 * 大交付整批拒收，而用户拿不到任何东西。**不要把它重新发明回来。**
 *
 * 现在这里有的是**两道形态不同的护栏**（`collect-policy.ts`，裁决在
 * `openspec/changes/topos-library-scale-guard/design.md`）：一份「根本不是交付物」的
 * 忽略清单（判据是这个文件由谁写下，不是它多大、什么后缀），以及一条**收满即停**的
 * 单轮上限——超限的用户拿到 `COLLECT_ROUND_LIMIT` 份加一条通知，而不是零份。
 */
import path from 'node:path';

import { COLLECT_ROUND_LIMIT, isIgnoredCollectPath } from './collect-policy.js';
import { digestOf } from './digest.js';
import type { ArtifactFs } from './ports.js';
import type { PublishArtifactInput } from './publish.js';
import { headsOf } from './version.js';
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
  /**
   * 跨轮次复用的摘要缓存，**由调用方持有**（见 {@link CollectedDigest}）。
   *
   * 不给即每一轮把整个交付目录重读一遍——那正是从前的行为，因此这一格缺席时
   * 本模块逐字与改动前相同。
   */
  readonly digests?: DigestCache | undefined;
  /**
   * 单轮收录上限，缺省 {@link COLLECT_ROUND_LIMIT}。**可覆盖只为让用例说得清**——
   * 用例要造 501 个文件才碰得到缺省值，而那测的是文件系统不是这里的判据。
   */
  readonly limit?: number | undefined;
}

/**
 * 一个文件上一轮算出来的摘要，连同**当时**的尺寸与修改时刻。
 *
 * 判据是这两样而不是路径本身：内容真的变了，尺寸与时刻必变其一——同一毫秒内的改写由
 * 尺寸兜住，尺寸不变的改写由时刻兜住。两样都没变时这一轮不必再读它的字节。
 *
 * **这不是「扫过一次就不管了」**：`touch` 一下会让时刻变、于是重读重算，而重算出来的
 * 摘要与从前相同，「内容没变不产生新版本」那条照常成立。缓存省下的只有读盘与哈希。
 */
export interface CollectedDigest {
  readonly bytes: number;
  readonly modifiedAt: number;
  readonly digest: string;
}

/**
 * 摘要缓存的形状。**调用方持有**，因为它的作用域是「一次运行的多个轮次」，
 * 而本模块每一轮被调用一次——存在模块里就成了一张只增不减、跨工作区共用的表。
 */
export type DigestCache = Map<string, CollectedDigest>;

export interface CollectedArtifact {
  readonly artifact: Artifact;
  /** 是否串上了同会话同名的上一版。 */
  readonly supersededPrevious: boolean;
}

/**
 * 一轮收录的结果。**「没收的有几份」必须交出去**，不能只回收到的那些：
 * 调用方要据它发通知（`register.ts`），而静默少收正是本仓明令禁止的形态。
 */
export interface CollectOutcome {
  readonly collected: readonly CollectedArtifact[];
  /**
   * 撞上单轮上限之后**没有收录**的候选文件数；没撞上即 0。
   *
   * 数的是"还剩几个没看"，不是"目录里有几个"：忽略规则挡掉的那些与早已收过的那些
   * 都不在里面——把它们算进去，用户会照着一个虚高的数字去整理一个其实没问题的目录。
   */
  readonly skipped: number;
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
export async function collectOutputDir(input: CollectOutputInput): Promise<CollectOutcome> {
  const listed = await input.fs.listFiles(input.dir);
  /*
   * **忽略规则在这里就把候选削掉**，而不是在循环里补一个 `continue`：削在前面，
   * 「还剩几份没收」那个数字才不会把访达的 `.DS_Store` 与 `node_modules/` 里的
   * 几万个文件算进去——那个数字是要给用户看的。判据本身写在 `collect-policy.ts`，
   * 一处常量，不散成几个 if。
   */
  const files = listed.filter((file) => !isIgnoredCollectPath(nameOf(input.dir, file.path)));
  if (files.length === 0) {
    return { collected: [], skipped: 0 };
  }
  const known = await indexExisting(input.library, input.origin.sessionId);

  const limit = input.limit ?? COLLECT_ROUND_LIMIT;
  const collected: CollectedArtifact[] = [];
  for (const [index, file] of files.entries()) {
    /*
     * **收满即停，并把剩下几份交出去。**
     *
     * 数的是**真的发布出去的份数**（`collected.length`），不是扫过几个：没变过的
     * 文件在下面那一步就被判成"收过了"，一个安静躺着的大目录因此不会每轮都撞线。
     *
     * 这不是那道被撤销的「整批不收」闸门（design D1–D3b）：那一档超限的用户拿到
     * **零份**，这一档拿到 `limit` 份，外加一条说得出下一步的通知。
     */
    if (collected.length >= limit) {
      return { collected, skipped: files.length - index };
    }
    const name = nameOf(input.dir, file.path);
    /*
     * **先拿摘要，字节能省则省。** 一个没动过的文件的摘要上一轮已经算过，而它接下来
     * 多半只会被判成「收过了」then `continue`——那条路上一个字节都不必读。
     */
    const content = await cachedDigestOf(input, file);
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
     * `known.headOf` 里，判据一个字没动。
     *
     * **后来又有一次报告长得几乎一样，但不是同一件事**，别把两者混在一起：
     * 「任务 a 发起了多个子代理，这时候我发起了新的任务 b，任务 b 里显示了任务 a
     * 子代理的产物」。那一次库里没有重复条目，错的是**哪一次运行把它宣告出去**，
     * 根因在接线（收录器挂在进程级总线上却不看是谁的轮次终止），修在
     * `composition/agent.ts` 的 `attachOutputCollector`。本处这条判据一个字没动——
     * 往这里加会话判据只会把上面那个 bug 原样复活。
     */
    if (known.hasDigest(content.digest)) {
      continue;
    }
    const previousId = known.headOf(name);
    const artifact = await input.library.publish({
      content: content.bytes ?? (await input.fs.readBytes(file.path)),
      name,
      origin: { ...input.origin, via: 'output-dir' },
      ...(input.labels === undefined ? {} : { labels: input.labels }),
      ...(previousId === undefined ? {} : { supersedes: previousId }),
    });
    known.add(artifact);
    collected.push({ artifact, supersededPrevious: previousId !== undefined });
  }
  return { collected, skipped: 0 };
}

/**
 * 这个文件此刻的摘要，**能不读就不读**。
 *
 * 交出字节的那一半是可空的：命中缓存时手上只有摘要，而那一路上多半根本用不着字节
 * （收过了就 `continue`）。真要发布时调用点再补一次读——命中缓存却仍要发布，
 * 只发生在这份内容被清理过或从未入库的那几个文件上。
 */
async function cachedDigestOf(
  input: CollectOutputInput,
  file: { readonly path: string; readonly bytes: number; readonly modifiedAt: number },
): Promise<{ readonly digest: string; readonly bytes?: Uint8Array | undefined }> {
  const cached = input.digests?.get(file.path);
  if (cached?.bytes === file.bytes && cached.modifiedAt === file.modifiedAt) {
    return { digest: cached.digest };
  }
  const bytes = await input.fs.readBytes(file.path);
  const digest = await digestOf(bytes);
  input.digests?.set(file.path, { bytes: file.bytes, modifiedAt: file.modifiedAt, digest });
  return { digest, bytes };
}

/**
 * 库里已有的那些，**按这一趟真正要问的两个问题各建一张表**。
 *
 * 从前这两问都是在一个数组上线性找：「这份内容收过没有」是 `find`，「这一版取代谁」
 * 每次还要先把全库跑一遍 `headsOf`。于是代价是 O(文件数 × 库条目数)——实测事故那次
 * 是 74,349 × 61,134，一轮收尾在事件循环里空转好几分钟，而运行正卡在这一步收不了场。
 *
 * **两张表都是等价重构，判据一个字没改**：同摘要取先出现的那一条（`find` 的语义）、
 * 同名同会话取最后创建的那一条（`resolveAutoSupersedes` 的语义，见那里的说明）。
 */
function indexExisting(
  library: CollectorLibrary,
  sessionId: string,
): Promise<{
  hasDigest(digest: string): boolean;
  headOf(name: string): ArtifactId | undefined;
  add(artifact: Artifact): void;
}> {
  return library
    .search({ includeHistory: true, includeCleaned: true })
    .then((existing) => buildIndex(existing, sessionId));
}

function buildIndex(
  existing: readonly { readonly artifact: Artifact; readonly status: string }[],
  sessionId: string,
): {
  hasDigest(digest: string): boolean;
  headOf(name: string): ArtifactId | undefined;
  add(artifact: Artifact): void;
} {
  const artifacts = existing.map((entry) => entry.artifact);
  const cleaned = new Set<ArtifactId>(
    existing.filter((entry) => entry.status === 'cleaned').map((entry) => entry.artifact.id),
  );
  const digests = new Set<string>();
  for (const artifact of artifacts) {
    if (!cleaned.has(artifact.id)) {
      digests.add(artifact.digest);
    }
  }
  // 同名同会话的链头：数组按创建顺序，后写的覆盖先写的，于是留下的正是「最后创建的那条」。
  const heads = new Map<string, ArtifactId>();
  for (const artifact of headsOf(artifacts)) {
    if (artifact.origin.sessionId === sessionId) {
      heads.set(artifact.name, artifact.id);
    }
  }
  return {
    hasDigest: (digest) => digests.has(digest),
    headOf: (name) => heads.get(name),
    add: (artifact): void => {
      digests.add(artifact.digest);
      // 新发布的这一条取代了同名那一条，它自己成为新的链头（它的会话就是本次会话）。
      heads.set(artifact.name, artifact.id);
    },
  };
}
