/**
 * 资料库：工作区级的产物索引 + 内容寻址存储（design D5）。
 *
 * 两个存储面各司其职，**都是既有的接缝，没有第二条落盘路径**：
 *  - 索引走 `EventStore`（只追加、分片、按序号读）。根是 `<workspace>/library`，
 *    因此它是**工作区级**的——做成进程级单例，第一个多工作区的宿主就会读到别人的产物。
 *  - 内容走 `BlobStore`（内容寻址、不可变）。它是**进程级**的，于是同样的内容
 *    跨工作区也只存一份——这正是去重能成立的原因，也是它不能挪进工作区的原因。
 *
 * **资料库不在沙箱可写范围内**：两者都在 `AGENT_HOME` 下，受限进程碰不到。
 *
 * 每次查询都重放一遍索引，不缓存。理由是「索引是唯一真相」：同一个工作区可能被
 * 另一个进程写过，缓存住的视图会悄悄变旧，而变旧的表现是「刚发布的东西查不到」。
 * 代价是每次查询一次顺序读——索引是元数据，量级远小于内容。
 */
import {
  ArtifactError,
  type Artifact,
  type ArtifactId,
  type ArtifactRecord,
} from '../artifact/types.js';
import { snapshotArtifact, type PublishArtifactInput } from '../artifact/publish.js';
import { historyOf } from '../artifact/version.js';
import type { BlobStore, EventStore, StreamId } from '../store/types.js';

import { artifactsOf, projectRecords, type ArtifactEntry } from './records.js';
import {
  DEFAULT_RETENTION_POLICY,
  assertRetentionPolicy,
  planRetention,
  type RetentionEviction,
  type RetentionPolicy,
} from './retention.js';
import { filterEntries, type ArtifactQuery } from './search.js';
import { explainLookup, lookupOf, tombstoneRecord, type ArtifactLookup } from './tombstone.js';

/** 索引流的名字。一个工作区一条流，不按会话分——产物脱离会话生命周期才谈得上资料库。 */
export const ARTIFACT_INDEX_STREAM: StreamId = 'index';

export interface SweepOptions {
  readonly policy?: RetentionPolicy | undefined;
  readonly now?: number | undefined;
}

export interface SweepReport {
  readonly evicted: readonly RetentionEviction[];
  /** 真正被删掉的对象定位符。少于 `evicted` 是正常的：去重下别人还引着它。 */
  readonly removedBlobs: readonly string[];
}

export interface ArtifactLibrary {
  readonly workspaceId: string;
  /** 发布一个产物：内容进内容寻址存储，元数据进只追加索引。 */
  publish(input: PublishArtifactInput): Promise<Artifact>;
  /** 查一个标识的结局：可用 / 已清理 / 不存在，三者可区分。 */
  get(id: ArtifactId): Promise<ArtifactLookup>;
  /** 检索。**只返回元数据**；缺省只给每条链的最新一环。 */
  search(query?: ArtifactQuery): Promise<readonly ArtifactEntry[]>;
  /** 展开某一环所在的版本链，由新到旧。 */
  history(id: ArtifactId): Promise<readonly ArtifactEntry[]>;
  /** 取回内容。已清理与不存在分别抛不同的码。 */
  fetch(id: ArtifactId): Promise<Uint8Array>;
  /** 标记 / 取消标记保留。 */
  pin(id: ArtifactId, pinned?: boolean): Promise<void>;
  /** 按保留策略清理：只删内容，索引留墓碑。 */
  sweep(options?: SweepOptions): Promise<SweepReport>;
}

export interface ArtifactLibraryOptions {
  readonly workspaceId: string;
  /** 索引流，根为 `<workspace>/library`。 */
  readonly index: EventStore<ArtifactRecord>;
  /** 内容寻址存储（进程级）。 */
  readonly blobs: BlobStore;
  readonly streamId?: StreamId | undefined;
  readonly now?: (() => number) | undefined;
  /**
   * 产物标识的来源，缺省用 Web Crypto 的随机 UUID。
   *
   * 可注入是为了测试能确定复现；**不做成「由内容派生」**：同样的内容发布两次
   * 是两条独立的记录（不同的名称、时间与溯源），派生式标识会把它们并成一个。
   */
  readonly newId?: (() => ArtifactId) | undefined;
  readonly retention?: RetentionPolicy | undefined;
}

function defaultId(): ArtifactId {
  return globalThis.crypto.randomUUID().replaceAll('-', '');
}

/** 装配好的内部状态。抽出来是为了让几个大动作各自成函数，而不是堆在工厂里。 */
interface LibraryCore {
  readonly workspaceId: string;
  readonly index: EventStore<ArtifactRecord>;
  readonly blobs: BlobStore;
  readonly stream: StreamId;
  readonly now: () => number;
  readonly newId: () => ArtifactId;
  readonly retention: RetentionPolicy;
  entries(): Promise<readonly ArtifactEntry[]>;
  entry(id: ArtifactId): Promise<ArtifactEntry | undefined>;
}

async function publishArtifact(core: LibraryCore, input: PublishArtifactInput): Promise<Artifact> {
  if (input.supersedes !== undefined && (await core.entry(input.supersedes)) === undefined) {
    throw new ArtifactError(
      'SUPERSEDES_NOT_FOUND',
      `声明取代的产物 ${input.supersedes} 不在本工作区的资料库中。` +
        '取代关系是显式声明的，指向一个不存在的标识只会留下一条断掉的链。',
    );
  }
  const artifact = await snapshotArtifact(
    { blobs: core.blobs, workspaceId: core.workspaceId, newId: core.newId, now: core.now },
    input,
  );
  await core.index.append(core.stream, [{ op: 'publish', artifact }]);
  return artifact;
}

/**
 * 删掉已经没人引用的对象。
 *
 * 内容寻址下同一个定位符可能被多条记录共用（去重的代价），**只删没人再引的**：
 * 少了这一步，清理一个历史版本会顺手删掉一个内容相同、仍然可用的最新版。
 */
async function removeDeadBlobs(
  core: LibraryCore,
  entries: readonly ArtifactEntry[],
  evicted: readonly RetentionEviction[],
): Promise<readonly string[]> {
  const remove = core.blobs.delete?.bind(core.blobs);
  if (remove === undefined) {
    throw new ArtifactError(
      'BLOB_DELETE_UNSUPPORTED',
      '当前对象存储后端没有删除能力，无法执行清理。' +
        '与其留下一批「记录说已清理、内容其实还在」的产物，不如当场拒绝。',
    );
  }
  const dead = new Set(evicted.map((eviction) => eviction.id));
  const locatorsOf = (entry: ArtifactEntry): string => entry.artifact.locator;
  // 幸存者 = 这次没被淘汰、且此前也没被清理过的那些。它们引着的对象一个都不能删。
  const live = new Set(
    entries
      .filter((entry) => !dead.has(entry.artifact.id) && entry.status !== 'cleaned')
      .map(locatorsOf),
  );
  const candidates = new Set(
    entries.filter((entry) => dead.has(entry.artifact.id)).map(locatorsOf),
  );
  const removed: string[] = [];
  for (const locator of candidates) {
    if (!live.has(locator) && (await remove(locator))) {
      removed.push(locator);
    }
  }
  return removed;
}

async function sweepLibrary(core: LibraryCore, options: SweepOptions): Promise<SweepReport> {
  const at = options.now ?? core.now();
  const entries = await core.entries();
  const evicted = planRetention(entries, options.policy ?? core.retention, at);
  if (evicted.length === 0) {
    return { evicted, removedBlobs: [] };
  }
  // 先确认删得掉，再落墓碑：反过来会留下一批「记录说已清理、内容其实还在」的产物。
  const removedBlobs = await removeDeadBlobs(core, entries, evicted);
  await core.index.append(
    core.stream,
    evicted.map((eviction) => tombstoneRecord(eviction.id, at, eviction.reason)),
  );
  return { evicted, removedBlobs };
}

export function createArtifactLibrary(options: ArtifactLibraryOptions): ArtifactLibrary {
  const workspaceId = options.workspaceId;
  const core: LibraryCore = {
    workspaceId,
    index: options.index,
    blobs: options.blobs,
    stream: options.streamId ?? ARTIFACT_INDEX_STREAM,
    now: options.now ?? Date.now,
    newId: options.newId ?? defaultId,
    retention: assertRetentionPolicy(options.retention ?? DEFAULT_RETENTION_POLICY),
    async entries(): Promise<readonly ArtifactEntry[]> {
      const records: ArtifactRecord[] = [];
      for await (const stored of core.index.read(core.stream)) {
        records.push(stored.value);
      }
      return projectRecords(records, { workspaceId });
    },
    async entry(id: ArtifactId): Promise<ArtifactEntry | undefined> {
      return (await core.entries()).find((entry) => entry.artifact.id === id);
    },
  };

  /**
   * 跨工作区检索一律拒绝，**且拒绝发生在读任何记录之前**。
   * 返回空数组是错的：那会让一次越权读起来像「那边什么都没有」。
   */
  const assertSameWorkspace = (requested: string | undefined): void => {
    if (requested !== undefined && requested !== workspaceId) {
      throw new ArtifactError(
        'CROSS_WORKSPACE_DENIED',
        `拒绝跨工作区访问产物：本资料库属于工作区 ${workspaceId}，请求指向 ${requested}。` +
          '产物不跨工作区共享——要用另一个工作区的东西，请由用户把它带进来。',
      );
    }
  };

  return Object.freeze({
    workspaceId,

    publish: (input: PublishArtifactInput) => publishArtifact(core, input),

    async get(id: ArtifactId): Promise<ArtifactLookup> {
      return lookupOf(id, await core.entry(id));
    },

    async search(query: ArtifactQuery = {}): Promise<readonly ArtifactEntry[]> {
      assertSameWorkspace(query.workspaceId);
      return filterEntries(await core.entries(), query);
    },

    async history(id: ArtifactId): Promise<readonly ArtifactEntry[]> {
      const entries = await core.entries();
      const byId = new Map(entries.map((entry) => [entry.artifact.id, entry]));
      return historyOf(artifactsOf(entries), id).flatMap((artifact) => {
        const entry = byId.get(artifact.id);
        return entry === undefined ? [] : [entry];
      });
    },

    async fetch(id: ArtifactId): Promise<Uint8Array> {
      const lookup = lookupOf(id, await core.entry(id));
      if (lookup.kind === 'missing') {
        throw new ArtifactError('ARTIFACT_NOT_FOUND', explainLookup(lookup));
      }
      if (lookup.kind === 'cleaned') {
        throw new ArtifactError('ARTIFACT_CLEANED', explainLookup(lookup));
      }
      return core.blobs.get(lookup.entry.artifact.locator);
    },

    async pin(id: ArtifactId, pinned = true): Promise<void> {
      if ((await core.entry(id)) === undefined) {
        throw new ArtifactError('ARTIFACT_NOT_FOUND', explainLookup(lookupOf(id, undefined)));
      }
      await core.index.append(core.stream, [{ op: 'pin', id, at: core.now(), pinned }]);
    },

    sweep: (sweepOptions: SweepOptions = {}) => sweepLibrary(core, sweepOptions),
  });
}
