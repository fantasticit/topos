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
import { kindOf } from './media.js';
import { inferMediaType } from './naming.js';
import type { ArtifactBlobWriter } from './ports.js';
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
  if (
    origin.sourcePath !== undefined &&
    (typeof origin.sourcePath !== 'string' ||
      !/^(?:\/|[a-zA-Z]:[\\/]|\\\\)/u.test(origin.sourcePath) ||
      origin.sourcePath.includes('\0'))
  ) {
    throw new ArtifactError('INVALID_ARTIFACT_INPUT', '产物源文件必须使用绝对路径。');
  }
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
    ...(origin.sourcePath === undefined ? {} : { sourcePath: origin.sourcePath }),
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
  /*
   * **名字答不出格式时，由字节答**（`inferMediaType`）。
   *
   * 这条兜底对**每一条入库路径**生效——显式发布、约定目录的轮次末收录都走这里。
   * 少了它，一份没有后缀的 PNG 在界面上只是一个图标：字节明明说得清它是一张图，
   * 而"能不能预览"完全押在调用方有没有把后缀写全上。那正是那次交付事故的形态。
   *
   * `input.mediaType` 显式给了就用它，一个字不改：那是调用方的声明。
   */
  const mediaType = input.mediaType ?? inferMediaType(name, input.content);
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

/*
 * **这里曾经有 `publishFromWorkspace`（「把工作区里的某个路径发布成产物」）与它的
 * 入参类型、以及一个只有它在用的 `ArtifactPublisher` 子集接口，随工具契约改动一并退役。**
 *
 * 新契约下模型给的是名字与内容、落点由工具决定，因此再没有"从一个已有路径发布"这条路。
 * 而它在退役之前**产线零调用者**，只被自己的用例引着——正是 `tdd-workflow.md` 点名的
 * 那种「有实现、有用例、有导出，全仓零调用者」。三个符号一起走，不留下半截。
 *
 * 「只需要 `publish` 的资料库子集」这个需求本身还在，由 `collect.ts` 的
 * `CollectorLibrary` 承担——那一个**按消费者的实际需要裁剪**（还要 `search`），
 * 而不是先摆一个通用子集在这里等人来用。
 */
