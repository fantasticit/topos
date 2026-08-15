/**
 * 发布即快照（design D2）。
 *
 * 发布时把**内容**写进内容寻址存储，而不是记一个指向工作区路径的引用。三个理由：
 *
 *  1. **稳定**：工作区文件后续被改被删，已发布产物不受影响。用户点开下载时拿到的
 *     永远是发布那一刻的东西。
 *  2. **安全**：产物落在沙箱可写范围之外，受限进程篡改不了它。
 *  3. **可跨会话引用**：产物脱离了会话生命周期，资料库才谈得上成立。
 *
 * 代价是存储翻倍。缓解靠内容摘要天然去重（同样内容只存一份）与保留策略，
 * 而不是靠退回引用模式——退回去省下的存储，是拿「下载时东西已经不在了」换的。
 */
import { digestOf } from './digest.js';
import { kindOf, mediaTypeOf } from './media.js';
import type { ArtifactBlobWriter, ArtifactFs } from './ports.js';
import {
  ArtifactError,
  assertArtifactName,
  isArtifactKind,
  isArtifactVia,
  type Artifact,
  type ArtifactId,
  type ArtifactKind,
  type ArtifactOrigin,
} from './types.js';

/** 发布一个产物所需的全部信息。**内容按字节给出**——路径不是内容。 */
export interface PublishArtifactInput {
  readonly content: Uint8Array;
  readonly name: string;
  readonly origin: ArtifactOrigin;
  readonly description?: string | undefined;
  readonly labels?: readonly string[] | undefined;
  /** 缺省由媒体类型推断。 */
  readonly kind?: ArtifactKind | undefined;
  /** 缺省由名称推断，认不出即 `application/octet-stream`。 */
  readonly mediaType?: string | undefined;
  /** 取代关系。**声明的，不是推断的**（design D4）。 */
  readonly supersedes?: ArtifactId | undefined;
  readonly pinned?: boolean | undefined;
  /** 覆盖发布时刻，仅用于重建与测试。 */
  readonly createdAt?: number | undefined;
}

export interface SnapshotDeps {
  readonly blobs: ArtifactBlobWriter;
  readonly workspaceId: string;
  readonly newId: () => ArtifactId;
  readonly now: () => number;
}

function assertOrigin(origin: ArtifactOrigin): ArtifactOrigin {
  if (!isArtifactVia(origin.via)) {
    throw new ArtifactError(
      'INVALID_ARTIFACT_INPUT',
      `产物的产生方式（origin.via）必须是 output-dir / publish / recovered 之一，收到：${String(origin.via)}。` +
        '它没有缺省值：分不清是被收录还是被显式发布，溯源就答不出「这份东西当初是谁产出的」。',
    );
  }
  if (typeof origin.sessionId !== 'string' || origin.sessionId === '') {
    throw new ArtifactError('INVALID_ARTIFACT_INPUT', '产物溯源必须带非空的 sessionId。');
  }
  if (typeof origin.runId !== 'string' || origin.runId === '') {
    throw new ArtifactError('INVALID_ARTIFACT_INPUT', '产物溯源必须带非空的 runId。');
  }
  return Object.freeze({
    sessionId: origin.sessionId,
    runId: origin.runId,
    via: origin.via,
    ...(origin.workItemId === undefined ? {} : { workItemId: origin.workItemId }),
    ...(origin.tool === undefined ? {} : { tool: origin.tool }),
  });
}

/** 标签去重并保序：同一个标签写两遍是笔误，不该在筛选里变成两次命中。 */
function normalizeLabels(labels: readonly string[] | undefined): readonly string[] {
  const seen = new Set<string>();
  for (const label of labels ?? []) {
    const trimmed = label.trim();
    if (trimmed !== '') {
      seen.add(trimmed);
    }
  }
  return Object.freeze([...seen]);
}

/**
 * 把内容做成一个不可变的产物。
 *
 * **先落内容，再造记录**：反过来的话，写内容失败会留下一条指向不存在对象的记录，
 * 而索引只追加，那条坏记录再也删不掉。
 */
export async function snapshotArtifact(
  deps: SnapshotDeps,
  input: PublishArtifactInput,
): Promise<Artifact> {
  const name = assertArtifactName(input.name);
  const origin = assertOrigin(input.origin);
  const digest = await digestOf(input.content);
  const stored = await deps.blobs.put(input.content);
  const mediaType = input.mediaType ?? mediaTypeOf(name);
  const kind = isArtifactKind(input.kind) ? input.kind : kindOf(mediaType);

  return Object.freeze({
    id: deps.newId(),
    workspaceId: deps.workspaceId,
    origin,
    name,
    labels: normalizeLabels(input.labels),
    kind,
    mediaType,
    bytes: input.content.byteLength,
    digest,
    locator: stored.locator,
    createdAt: input.createdAt ?? deps.now(),
    ...(input.description === undefined ? {} : { description: input.description }),
    ...(input.supersedes === undefined ? {} : { supersedes: input.supersedes }),
    ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
  });
}

/** 只需要 `publish` 的资料库子集——发布方不必也不该拿到清理与检索。 */
export interface ArtifactPublisher {
  publish(input: PublishArtifactInput): Promise<Artifact>;
}

export interface PublishFromWorkspaceInput extends Omit<PublishArtifactInput, 'content' | 'name'> {
  readonly library: ArtifactPublisher;
  readonly fs: ArtifactFs;
  /** **已过边界判定的绝对路径**：本函数不做边界检查，那是工具面守卫的事。 */
  readonly path: string;
  /** 缺省取路径的最后一段。 */
  readonly name?: string | undefined;
}

/** 把工作区里的一个文件发布成产物。读的是字节，发布的是快照。 */
export async function publishFromWorkspace(input: PublishFromWorkspaceInput): Promise<Artifact> {
  const { library, fs, path: filePath, name, ...rest } = input;
  const content = await fs.readBytes(filePath);
  return library.publish({
    ...rest,
    content,
    name: name ?? filePath.replaceAll('\\', '/').split('/').pop() ?? filePath,
  });
}
