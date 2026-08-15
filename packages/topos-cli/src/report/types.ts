/**
 * 现场归档的形状（design D5）。
 *
 * 类型单列一处，是因为归档是**要发给别人的东西**：它的字段清单就是这份现场
 * 对外承诺的全部内容。混在收集逻辑里，「归档里到底有什么」就得靠通读代码回答，
 * 而那正是收到一份归档的人最先要问的问题。
 */
import type { SandboxFacts } from '../commands/doctor.js';

/**
 * 沙箱事实：**后端名与执行完整性**，design D5 点名要的就是这两样。
 *
 * 直接复用自检那一份，不另立一个结构相同的类型：两份定义迟早会漂移，
 * 而漂移的后果是「自检说 partial、归档说 full」这种最能误导人的不一致。
 */
export type SandboxSiteFacts = SandboxFacts;

/** 归档格式版本。**变更即破坏性**：读归档的工具靠它决定怎么解析。 */
export const REPORT_FORMAT_VERSION = 1;

/** 归档的自述标记。让一个裸文件不必靠文件名就能被认出来。 */
export const REPORT_KIND = 'topos.report';

export interface VersionFacts {
  readonly cli: string;
  readonly core: string;
  /** 协议主版本：兼容单元。 */
  readonly protocolMajor: number;
  /** 协议次版本：只表达"可能多发些什么"。 */
  readonly protocolMinor: number;
  readonly node: string;
  readonly platform: string;
  readonly arch: string;
}

export interface SessionFacts {
  readonly sessionId: string;
  /** 分片数。日志跨分片连续，导出的是合并后的完整事件流，这个数只作证据。 */
  readonly segmentCount: number;
  readonly eventCount: number;
  readonly events: readonly { readonly seq: number; readonly event: Record<string, unknown> }[];
}

export interface SpanFacts {
  /** 跨度文件在不在。**不在不等于运行没发生**，见 README 的协议缺口一节。 */
  readonly present: boolean;
  readonly count: number;
  readonly records: readonly Record<string, unknown>[];
}

export interface WorkspaceFileEntry {
  /** 相对工作区文件根的路径，一律 `/` 分隔。**绝不导出绝对路径。** */
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  /** 仅 `--include-files` 时存在。 */
  readonly content?: string;
}

export interface WorkspaceFacts {
  readonly workspaceId: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  /** 是否含文件正文。**缺省 false**，且必须在归档里标注出来（design D5）。 */
  readonly includesContents: boolean;
  readonly files: readonly WorkspaceFileEntry[];
}

export interface RunLocation {
  readonly runId: string;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly userId: string;
  /** epoch 毫秒。 */
  readonly startedAt: number;
}

export interface RedactionFacts {
  /** 恒为 `whitelist`：写进归档，好让收到它的人知道没被导出的东西有多少。 */
  readonly policy: 'whitelist';
  readonly placeholder: string;
  /** 被丢弃的字段总数。**只有计数，没有名字。** */
  readonly omittedFields: number;
  readonly note: string;
}

export interface ReportArchive {
  readonly kind: typeof REPORT_KIND;
  readonly formatVersion: number;
  /** epoch 毫秒。 */
  readonly generatedAt: number;
  readonly run: RunLocation;
  readonly redaction: RedactionFacts;
  readonly versions: VersionFacts;
  readonly sandbox: SandboxSiteFacts;
  readonly config: Readonly<Record<string, string>>;
  readonly session: SessionFacts;
  readonly spans: SpanFacts;
  readonly workspace: WorkspaceFacts;
}
