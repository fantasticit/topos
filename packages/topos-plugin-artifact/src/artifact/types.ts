/**
 * 产物的词汇表（design `topos-artifacts` D1 / D3）。
 *
 * 一条贯穿本模块的定义，写在最前面是因为它最容易被实现偏：
 * **产物是显式声明的交付物，不是「工作区所有文件」。** 工作区里同时躺着最终产出、
 * 临时脚本、依赖目录、日志与草稿；把它们全部收录，资料库立刻退化成一份带时间戳的
 * 目录列表，「便于查看使用」当场落空。因此只有两条路能造出产物：约定输出目录的
 * **轮次结束扫描**，与**显式发布**。判定不看后缀——误收比漏收更难纠正。
 */

/** 产物标识。**不透明**：不得从中解析出名称、路径或时间。 */
export type ArtifactId = string;

/**
 * 粗分类：界面据它选图标、决定预览方式。
 *
 * 刻意保持粗粒度——**核心不认识任何具体格式**，细分是预览提供方与界面的事。
 * 多一档就多一处需要认识格式的地方，而那正是 D9 要挡住的。
 */
export const ARTIFACT_KINDS = [
  'document',
  'image',
  'archive',
  'data',
  'code',
  'report',
  'other',
] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

/**
 * 产物是怎么来的。
 *
 * `recovered` 是第三种，且不是设计新增的产生方式：它只出现在**索引重建**的结果里，
 * 表示这条记录是从内容寻址存储里捞回来的残骸，名称与溯源都已不可考。
 * 不给它一个独立取值，重建出来的记录就会伪装成一次真实的发布，
 * 而「这份东西当初是谁产出的」从此永远答错。
 */
export const ARTIFACT_VIA = ['output-dir', 'publish', 'recovered'] as const;
export type ArtifactVia = (typeof ARTIFACT_VIA)[number];

/** 溯源：哪次会话、哪次运行、哪个工作项、哪个工具产生的。 */
export interface ArtifactOrigin {
  /** 宿主核验的源文件绝对路径；缺省仍按标准交付目录定位。 */
  readonly sourcePath?: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly workItemId?: string | undefined;
  readonly tool?: string | undefined;
  readonly via: ArtifactVia;
}

export interface Artifact {
  readonly id: ArtifactId;
  readonly workspaceId: string;
  readonly origin: ArtifactOrigin;
  readonly name: string;
  readonly description?: string | undefined;
  readonly labels: readonly string[];
  readonly kind: ArtifactKind;
  readonly mediaType: string;
  readonly bytes: number;
  /** 内容摘要：去重、完整性校验、内容寻址的键。 */
  readonly digest: string;
  /**
   * 不透明定位符（`BlobStore`）。
   *
   * 与 `digest` 分成两个字段，即便本地实现里两者恰好同值：摘要是**内容的性质**，
   * 定位符是**存储的说法**。合成一个字段，换一个不以摘要为键的后端时，
   * 要么摘要失真、要么定位符被人当摘要用来比对内容。
   */
  readonly locator: string;
  /** 发布时刻，epoch 毫秒。 */
  readonly createdAt: number;
  /** 版本链：本产物取代了哪一个。**声明的，不是推断的**。 */
  readonly supersedes?: ArtifactId | undefined;
  /** 用户标记保留，不参与自动清理。 */
  readonly pinned?: boolean | undefined;
}

/**
 * 清理原因。**「为什么没了」必须能答上来**——用户看到的应是
 * 「已过期清理」而不是一个无法解释的空白。
 */
export const TOMBSTONE_REASONS = [
  /** 超过时间上限。 */
  'expired',
  /** 被取代的历史版本超过它**更短**的那份保留期。 */
  'superseded-expired',
  /** 工作区产物数量超上限，按时间淘汰。 */
  'count-limit',
  /** 工作区产物总大小超上限，按时间淘汰。 */
  'size-limit',
  /** 用户显式删除。 */
  'removed',
] as const;
export type TombstoneReason = (typeof TOMBSTONE_REASONS)[number];

/** 一条发布记录：产物的全部元数据。 */
export interface ArtifactPublishRecord {
  readonly op: 'publish';
  readonly artifact: Artifact;
}

/**
 * 一条墓碑记录：**内容没了，记录还在**。
 *
 * 清理时删掉索引记录省事得多，代价是「已清理」与「从来没有过」从此不可分——
 * 而这两件事对用户的含义完全不同。
 */
export interface ArtifactTombstoneRecord {
  readonly op: 'tombstone';
  readonly id: ArtifactId;
  readonly at: number;
  readonly reason: TombstoneReason;
}

/** 一条标记保留记录。索引只追加，因此改标记也是追加一条，而不是回头改旧记录。 */
export interface ArtifactPinRecord {
  readonly op: 'pin';
  readonly id: ArtifactId;
  readonly at: number;
  readonly pinned: boolean;
}

export type ArtifactRecord = ArtifactPublishRecord | ArtifactTombstoneRecord | ArtifactPinRecord;

export const ARTIFACT_ERROR_CODES = [
  /** 跨工作区检索或取回——与记忆接缝同一条约束，一律拒绝。 */
  'CROSS_WORKSPACE_DENIED',
  /** 这个标识在索引里根本不存在。 */
  'ARTIFACT_NOT_FOUND',
  /** 记录还在，内容已被保留策略清理。**与「不存在」是两码事。** */
  'ARTIFACT_CLEANED',
  /** 名称非法（空、含路径分隔符或 `..`）。 */
  'INVALID_ARTIFACT_NAME',
  /** 入参不合法（未知的产生方式、非法的保留期）。 */
  'INVALID_ARTIFACT_INPUT',
  /** 声明取代了一个不存在的产物——宁可当场拒绝，也不留一条断掉的链。 */
  'SUPERSEDES_NOT_FOUND',
  /** 后端没有删除能力，清理无从执行。 */
  'BLOB_DELETE_UNSUPPORTED',
  /** 后端没有枚举能力，索引重建无从执行。 */
  'BLOB_LIST_UNSUPPORTED',
] as const;
export type ArtifactErrorCode = (typeof ARTIFACT_ERROR_CODES)[number];

/** 产物层的统一错误。带 `code` 便于调用方分流，不必去匹配错误文案。 */
export class ArtifactError extends Error {
  readonly code: ArtifactErrorCode;

  constructor(code: ArtifactErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ArtifactError';
    this.code = code;
  }
}

export function isArtifactError(value: unknown): value is ArtifactError {
  return value instanceof ArtifactError;
}

export function isArtifactKind(value: unknown): value is ArtifactKind {
  return typeof value === 'string' && (ARTIFACT_KINDS as readonly string[]).includes(value);
}

export function isArtifactVia(value: unknown): value is ArtifactVia {
  return typeof value === 'string' && (ARTIFACT_VIA as readonly string[]).includes(value);
}

/**
 * 产物名称的校验。
 *
 * 允许 `/`（收录时名称就是相对输出目录的路径，层级是有意义的），但拒绝
 * `..`、绝对路径与空段：名称会被取回工具当作落盘的相对路径用，
 * 一个没拦住的 `..` 就能让「取回到工作区」变成写到工作区之外。
 */
export function assertArtifactName(name: unknown): string {
  const invalid = (reason: string): ArtifactError =>
    new ArtifactError('INVALID_ARTIFACT_NAME', `产物名称不合法（${reason}）：${String(name)}`);
  if (typeof name !== 'string' || name.trim() === '') {
    throw invalid('必须是非空字符串');
  }
  const normalized = name.replaceAll('\\', '/');
  if (normalized.startsWith('/')) {
    throw invalid('不能是绝对路径');
  }
  const segments = normalized.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw invalid('不能含空段、`.` 或 `..`');
  }
  if (normalized.includes('\0')) {
    throw invalid('不能含 NUL');
  }
  return normalized;
}
