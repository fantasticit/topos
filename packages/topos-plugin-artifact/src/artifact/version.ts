/**
 * 版本链（design D4）。
 *
 * 一次运行里模型迭代产出同一交付物的多个版本是常态。没有版本链，资料库会被同一个
 * 东西的十几个副本淹没，用户找不到「最终是哪个」。
 *
 * **取代关系是声明的，不是推断的。** 本模块因此没有、将来也不该有任何按文件名相似度
 * 或内容相似度合并版本的代码：错误地把两份不同的交付物并成一条链，用户会**看不见**
 * 其中一份，而它看上去与「本来就没产出」一模一样。多列一行则一眼就能看出来。
 * 这条取舍在 design 里的说法是——**宁可多列，不可错并**。
 *
 * 唯一的自动串联发生在**同一会话内、同名、经约定输出目录收录**这一处（见 `collect.ts`），
 * 因为那三个条件合起来足以断定「这是同一个东西的下一版」。跨会话一律要显式声明。
 */
import type { Artifact, ArtifactId } from './types.js';

/** 被别的产物取代了的那些标识。 */
export function supersededIds(artifacts: readonly Artifact[]): ReadonlySet<ArtifactId> {
  const taken = new Set<ArtifactId>();
  for (const artifact of artifacts) {
    if (artifact.supersedes !== undefined) {
      taken.add(artifact.supersedes);
    }
  }
  return taken;
}

/**
 * 每条链的最新一环。
 *
 * 判据是「没有任何产物声明取代了我」——注意这与「我取代了别人」无关：
 * 一条三环的链里，中间那环两者皆有，它不是最新一环。
 */
export function headsOf(artifacts: readonly Artifact[]): readonly Artifact[] {
  const taken = supersededIds(artifacts);
  return artifacts.filter((artifact) => !taken.has(artifact.id));
}

/**
 * 从某一环出发展开历史：**由新到旧**，含它自己。
 *
 * 沿 `supersedes` 单向下行，因此不存在歧义——两个产物都声明取代同一个旧版时
 * （模型忘了串、或真的分叉了），它们各自是一条链的最新一环，两条链共享那个旧版。
 * 这正是「宁可多列」的形态：用户看到两条并列的链，而不是一条被猜出来的合并链。
 *
 * 链上出现环（只可能来自被篡改的索引）时在重复处停下，不死循环。
 */
export function historyOf(artifacts: readonly Artifact[], id: ArtifactId): readonly Artifact[] {
  const byId = new Map(artifacts.map((artifact) => [artifact.id, artifact]));
  const chain: Artifact[] = [];
  const seen = new Set<ArtifactId>();
  let cursor = byId.get(id);
  while (cursor !== undefined && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    chain.push(cursor);
    cursor = cursor.supersedes === undefined ? undefined : byId.get(cursor.supersedes);
  }
  return chain;
}

export interface AutoSupersedesInput {
  /** 已有的产物，按创建顺序。 */
  readonly artifacts: readonly Artifact[];
  readonly name: string;
  /** **同一会话**才自动串——跨会话的取代必须显式声明。 */
  readonly sessionId: string;
}

/**
 * 同会话内同名收录的自动取代关系。
 *
 * 三个条件缺一不可：同名、同会话、且候选本身是一条链的最新一环。少了最后一条，
 * 第三次收录会去取代第一版而不是第二版，链就分了叉。
 *
 * 内容相似度**不参与判定**，名称相似度同样不参与——只认完全相同的名称。
 */
export function resolveAutoSupersedes(input: AutoSupersedesInput): ArtifactId | undefined {
  const candidates = headsOf(input.artifacts).filter(
    (artifact) => artifact.name === input.name && artifact.origin.sessionId === input.sessionId,
  );
  // 同名同会话的最新一环可能不止一条（上一次收录后有人又显式发布了同名产物）：
  // 取最后创建的那一条，即「上一版」。
  return candidates.at(-1)?.id;
}
