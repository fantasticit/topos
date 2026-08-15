/**
 * `src/report/` —— 现场导出（design D5、D7）。
 *
 * 三个文件各管一件事，且顺序是单向的：`collect` 取事实 → `redact` 过白名单 →
 * `archive` 装箱。没有反向依赖，因此"有没有哪条路径绕过了脱敏"是看得出来的。
 *
 * 本目录**不在包的转出面上**：宿主要的是 `topos report` 这条命令，
 * 而不是我们的收集器与登记表——后者一旦成为契约，往登记表上加一个字段
 * 就成了破坏性变更，而那张表本来就该随协议一起长。
 */
export { buildArchive, defaultArchiveName, serializeArchive, writeArchive } from './archive.js';
export type { BuildArchiveInput } from './archive.js';

export {
  AGENT_HOME_ALIAS,
  WORKSPACE_ALIAS,
  collectSession,
  collectSite,
  collectSpans,
  collectWorkspaceFiles,
  coreVersion,
  versionFacts,
} from './collect.js';
export type { SessionCollection, SiteCollection, SiteInput, SpanCollection } from './collect.js';

export {
  CONFIG_RULES,
  OMISSION_NOTE,
  REPORT_PLACEHOLDER,
  SESSION_EVENT_RULES,
  SPAN_ATTRIBUTE_PREFIX,
  SPAN_RULES,
  applyMap,
  createRedactor,
  hostOnly,
  redactConfig,
  redactSessionEvent,
  redactSpan,
} from './redact.js';
export type {
  ConfigPolicy,
  FieldMap,
  FieldRule,
  ListRule,
  PathAlias,
  RedactedEvent,
  RedactedResult,
  Redactor,
  ValuePolicy,
} from './redact.js';

export { REPORT_FORMAT_VERSION, REPORT_KIND } from './types.js';
export type {
  RedactionFacts,
  ReportArchive,
  RunLocation,
  SandboxSiteFacts,
  SessionFacts,
  SpanFacts,
  VersionFacts,
  WorkspaceFacts,
  WorkspaceFileEntry,
} from './types.js';
