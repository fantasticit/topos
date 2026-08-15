/**
 * 索引重建（tasks 4.6）。
 *
 * 索引是只追加的文本行，最常见的损坏是**末尾半截行**（写到一半掉电）。因此重建分两步：
 *
 *  1. **抢救**：从头顺序读，读到读不下去为止，把读到的交出去且**永不抛错**。
 *     调用方要的是「还剩多少」，一个异常只能告诉它「有问题」。
 *
 *     存储层对这两种损坏的处置不同（`topos-core-foundation` design §8），本模块
 *     的两条路径正是对着它们：**末片的最后一行**残缺算正常截断，抢救能拿回它之前的
 *     全部记录，`corrupt` 为假；**其余任何位置**的损坏仍然 fail-closed，整片被拒
 *     （`CORRUPT_SEGMENT`），抢救结果是零条。后一种才是第 2 步兜底存在的理由——
 *     那时索引指望不上，只能问内容寻址存储「盘上还有哪些对象」。
 *  2. **补残骸**：内容寻址存储里还在、但抢救出来的记录里没有提到的对象，
 *     各补一条最小记录：摘要、大小与时间。名称、溯源与版本链**不可考**，
 *     因此产生方式记为 `recovered`——伪装成一次真实发布，会让「这份东西当初是谁
 *     产出的」从此永远答错。
 *
 * ## 一条必须知道的边界
 *
 * 对象存储是**进程级**的（跨工作区去重就是靠这一点）。因此枚举它拿到的对象里，
 * 可能混有**别的工作区**的内容。本函数不可能替调用方分辨——索引正是那份分辨依据，
 * 而它恰好坏了。所以：重建出来的残骸条目一律标 `recovered`，调用方应当把它当作
 * 一次**人工修复的输入**而不是自动恢复的结果；只在单工作区部署里才谈得上无损。
 * 要精确恢复，请传 `locators` 把候选限定在已知属于本工作区的那些对象上。
 */
import { digestOf } from '../artifact/digest.js';
import {
  ArtifactError,
  type Artifact,
  type ArtifactId,
  type ArtifactRecord,
} from '../artifact/types.js';
import type { BlobEntry, BlobStore, EventStore, StreamId } from '../store/types.js';

export interface SalvageReport {
  readonly records: readonly ArtifactRecord[];
  /** 是否在中途读不下去了。**这一位不能省**：否则「读完了」与「读崩了」不可分。 */
  readonly corrupt: boolean;
}

/**
 * 尽可能多地读出记录。读到坏行就停，把已读到的交出去。
 *
 * 不抛错：调用方要的是「还剩多少」，而一个异常只能告诉它「有问题」。
 */
export async function salvageIndex(
  index: Pick<EventStore<ArtifactRecord>, 'read'>,
  stream: StreamId,
): Promise<SalvageReport> {
  const records: ArtifactRecord[] = [];
  try {
    for await (const stored of index.read(stream)) {
      records.push(stored.value);
    }
  } catch {
    return { records, corrupt: true };
  }
  return { records, corrupt: false };
}

export interface RebuildInput {
  readonly workspaceId: string;
  readonly blobs: Pick<BlobStore, 'list' | 'get'>;
  /** 抢救出来的记录，缺省当作一条都没救回来。 */
  readonly salvaged?: readonly ArtifactRecord[] | undefined;
  /**
   * 把候选对象限定在这些定位符内。
   *
   * **多工作区部署应当给它**：不给就等于同意把进程里所有工作区的对象都当作
   * 本工作区的残骸列出来（见文件头）。
   */
  readonly locators?: readonly string[] | undefined;
  readonly newId?: (() => ArtifactId) | undefined;
}

export interface RebuildReport {
  /** 重建后的完整记录流：抢救出来的在前，残骸在后。 */
  readonly records: readonly ArtifactRecord[];
  /** 新补出来的残骸条数。 */
  readonly recovered: number;
}

function referencedLocators(records: readonly ArtifactRecord[]): ReadonlySet<string> {
  const seen = new Set<string>();
  for (const record of records) {
    if (record.op === 'publish') {
      seen.add(record.artifact.locator);
    }
  }
  return seen;
}

function defaultId(): ArtifactId {
  return globalThis.crypto.randomUUID().replaceAll('-', '');
}

/**
 * 残骸的名称。
 *
 * 用定位符前缀而不是「未知」一类的占位：同一次重建可能补出几十条，全叫同一个名字
 * 等于让用户在一列一模一样的行里挑。前缀短到能读，长到不撞。
 */
function recoveredName(entry: BlobEntry): string {
  return `recovered-${entry.locator.slice(0, 12)}`;
}

async function recoverOne(
  input: RebuildInput,
  entry: BlobEntry,
  newId: () => ArtifactId,
): Promise<Artifact> {
  const content = await input.blobs.get(entry.locator);
  return {
    id: newId(),
    workspaceId: input.workspaceId,
    // 会话与运行都不可考。留空字符串会让下游以为「有，只是空的」，
    // 因此显式写成一个**看得出是残骸**的值。
    origin: { sessionId: 'unknown', runId: 'unknown', via: 'recovered' },
    name: recoveredName(entry),
    labels: ['recovered'],
    kind: 'other',
    mediaType: 'application/octet-stream',
    bytes: entry.bytes,
    digest: await digestOf(content),
    locator: entry.locator,
    createdAt: entry.createdAt,
  };
}

/** 重建索引记录流。**不落盘**：写回去是调用方的决定，本函数只算出该写什么。 */
export async function rebuildArtifactIndex(input: RebuildInput): Promise<RebuildReport> {
  const list = input.blobs.list?.bind(input.blobs);
  if (list === undefined) {
    throw new ArtifactError(
      'BLOB_LIST_UNSUPPORTED',
      '当前对象存储后端没有枚举能力，无法从内容重建索引。' +
        '重建的全部依据就是「盘上还有哪些对象」，枚举不了就没有依据可言。',
    );
  }
  const salvaged = input.salvaged ?? [];
  const referenced = referencedLocators(salvaged);
  const allowed = input.locators === undefined ? undefined : new Set(input.locators);
  const newId = input.newId ?? defaultId;

  const records: ArtifactRecord[] = [...salvaged];
  let recovered = 0;
  for (const entry of await list()) {
    if (referenced.has(entry.locator) || (allowed !== undefined && !allowed.has(entry.locator))) {
      continue;
    }
    records.push({ op: 'publish', artifact: await recoverOne(input, entry, newId) });
    recovered += 1;
  }
  return { records, recovered };
}
