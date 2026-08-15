/**
 * 收集一次运行的现场（design D5）。
 *
 * 本模块只负责**把事实取出来**，脱敏一律走 `redact.ts`：取与滤分开，才谈得上
 * 「有没有哪条路径绕过了脱敏」是可以一眼看出来的——本文件里每一个出口都经过
 * 一个 `Redactor`，没有第二条路。
 *
 * 六样东西，逐一对应 design D5 的表：会话日志、跨度记录、版本信息、沙箱事实、
 * 配置、工作区清单。其中两样在这个阶段是**如实的空**，而不是遗漏：
 *
 *  - **跨度记录**：`@topos/core` 目前不产出 `spans.jsonl`（布局里有它的位置，
 *    但没有任何代码在写）。这里照读不误，文件不在就如实报 `present: false`。
 *  - **工作区文件正文**：缺省不导出，`--include-files` 才开，且开了要在归档里标注。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { openSessionLog, streamIdForSession } from '@topos/core';
import type { ProcessContext, SessionEvent, StoredRecord } from '@topos/core';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION } from '@topos/core/protocol';

import type { EnvTable } from '../commands/config.js';
import { resolveSettings } from '../commands/settings.js';
import { openWorkspace } from '../commands/runtime.js';
import { CLI_VERSION } from '../version.js';

import { createRedactor, redactSessionEvent, redactSpan, type Redactor } from './redact.js';
import type {
  RunLocation,
  SessionFacts,
  SpanFacts,
  VersionFacts,
  WorkspaceFacts,
  WorkspaceFileEntry,
} from './types.js';

/**
 * `@topos/core` 的包版本。
 *
 * 读 `package.json` 而不是引一个常量：**core 没有把版本放在转出面上**，
 * 而现场导出必须报得出它——收到归档的人要靠它判断这份现场出自哪一版运行时。
 * 解析走 `exports` 里公开的 `./package.json` 入口，不是深挖 `node_modules` 路径。
 */
export function coreVersion(): string {
  const resolved = createRequire(import.meta.url).resolve('@topos/core/package.json');
  const manifest = JSON.parse(readFileSync(resolved, 'utf8')) as { version?: unknown };
  return typeof manifest.version === 'string' ? manifest.version : 'unknown';
}

export function versionFacts(): VersionFacts {
  return {
    cli: CLI_VERSION,
    core: coreVersion(),
    protocolMajor: PROTOCOL_MAJOR_VERSION,
    protocolMinor: PROTOCOL_MINOR_VERSION,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
  };
}

// ── 会话日志 ──────────────────────────────────────────────────────────────

export interface SessionCollection {
  readonly facts: SessionFacts;
  readonly omitted: number;
}

export function collectSession(
  sessionId: string,
  segmentCount: number,
  records: readonly StoredRecord<SessionEvent>[],
  redactor: Redactor,
): SessionCollection {
  let omitted = 0;
  const events: { seq: number; event: Record<string, unknown> }[] = [];
  for (const record of records) {
    const applied = redactSessionEvent(record.seq, record.value, redactor);
    omitted += applied.omitted;
    if (applied.value !== undefined) {
      events.push(applied.value);
    }
  }
  return {
    facts: { sessionId, segmentCount, eventCount: events.length, events },
    omitted,
  };
}

// ── 跨度 ──────────────────────────────────────────────────────────────────

export interface SpanCollection {
  readonly facts: SpanFacts;
  readonly omitted: number;
}

/**
 * 读跨度文件。
 *
 * **读不到不是错误**：跨度尚未由运行时产出，文件不存在是当前的正常状态。
 * 报 `present: false` 而不是抛错——一份少了跨度的现场仍然有用，
 * 而一次因为跨度缺席就失败的导出没有任何用。
 */
export async function collectSpans(spansPath: string, redactor: Redactor): Promise<SpanCollection> {
  const text = await readFile(spansPath, 'utf8').catch(() => undefined);
  if (text === undefined) {
    return { facts: { present: false, count: 0, records: [] }, omitted: 0 };
  }
  let omitted = 0;
  const records: Record<string, unknown>[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    // 坏行不能带垮整份现场：跳过并计数，与"未登记字段"同一个出口。
    const parsed = parseJson(line);
    if (parsed === undefined) {
      omitted += 1;
      continue;
    }
    const applied = redactSpan(parsed, redactor);
    omitted += applied.omitted;
    records.push(applied.value);
  }
  return { facts: { present: true, count: records.length, records }, omitted };
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

// ── 工作区清单 ────────────────────────────────────────────────────────────

/** 递归列出相对路径，一律 `/` 分隔。**不跟随符号链接**——跟随就出得了工作区。 */
async function listFiles(root: string, prefix = ''): Promise<readonly string[]> {
  const entries = await readdir(path.join(root, prefix), { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...(await listFiles(root, relative)));
    } else if (entry.isFile()) {
      out.push(relative);
    }
  }
  return out;
}

/** 含 NUL 字节即当二进制：正文导出对它毫无意义，只会把归档撑大。 */
function isBinary(bytes: Buffer): boolean {
  return bytes.includes(0);
}

async function fileEntry(
  root: string,
  relative: string,
  includeContents: boolean,
  redactor: Redactor,
): Promise<WorkspaceFileEntry> {
  const full = path.join(root, relative);
  const bytes = await readFile(full);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const base = { path: relative, bytes: bytes.byteLength, sha256: digest };
  return includeContents && !isBinary(bytes)
    ? { ...base, content: redactor.text(bytes.toString('utf8')) }
    : base;
}

/**
 * 工作区清单：**文件列表与摘要**，缺省不含正文（design D5）。
 *
 * 只导出相对路径：绝对路径带着本机账户名，而"哪个文件"这件事相对路径已经说清了。
 */
export async function collectWorkspaceFiles(
  workspaceId: string,
  filesRoot: string,
  includeContents: boolean,
  redactor: Redactor,
): Promise<WorkspaceFacts> {
  const exists = await stat(filesRoot).then(
    (info) => info.isDirectory(),
    () => false,
  );
  const relatives = exists ? await listFiles(filesRoot) : [];
  const files: WorkspaceFileEntry[] = [];
  for (const relative of relatives) {
    files.push(await fileEntry(filesRoot, relative, includeContents, redactor));
  }
  return {
    workspaceId,
    fileCount: files.length,
    totalBytes: files.reduce((sum, each) => sum + each.bytes, 0),
    includesContents: includeContents,
    files,
  };
}

// ── 会话与工作区的打开 ────────────────────────────────────────────────────

export interface SiteInput {
  readonly runtime: ProcessContext;
  readonly env: EnvTable;
  readonly location: RunLocation;
  readonly includeFiles: boolean;
}

export interface SiteCollection {
  readonly session: SessionFacts;
  readonly spans: SpanFacts;
  readonly workspace: WorkspaceFacts;
  readonly omitted: number;
  readonly redactor: Redactor;
}

/** 归档里给绝对路径根用的替身。**相对位置留着，账户名不留。** */
export const WORKSPACE_ALIAS = '<workspace>';
export const AGENT_HOME_ALIAS = '<agent-home>';

/**
 * 收集会话、跨度与工作区清单。
 *
 * 脱敏器在这里造，而且是在**打开工作区之后**造：它要的两样东西——本次真正在用的
 * 凭证原值、以及本机那两个绝对路径根——一个只有配置知道，另一个只有工作区知道。
 * 造在更外层就得把凭证多传一道，多一道就多一处可能被记进日志的地方。
 *
 * **凭证走的是解析后的设置，不是 `readConfig(env)`。** 密钥现在也可以落在
 * `cli/config.json` 里；只读环境变量的话，脱敏器对那把密钥一无所知——
 * 而归档是拿去发给别人的东西，"少抹一个"和"没抹"后果相同。
 */
export async function collectSite(input: SiteInput): Promise<SiteCollection> {
  const config = await resolveSettings(input.runtime, input.env);
  const workspace = await openWorkspace(input.runtime, {
    userId: input.location.userId,
    workspaceId: input.location.workspaceId,
    createIfMissing: false,
  });
  const redactor = createRedactor(config.endpoint === undefined ? [] : [config.endpoint.apiKey], [
    { value: workspace.scope.paths.files, label: WORKSPACE_ALIAS },
    { value: input.runtime.home, label: AGENT_HOME_ALIAS },
  ]);
  try {
    const log = openSessionLog({ store: workspace.events, sessionId: input.location.sessionId });
    const segments = await workspace.events.segments(streamIdForSession(input.location.sessionId));
    const session = collectSession(
      input.location.sessionId,
      segments.length,
      await log.records(),
      redactor,
    );
    const spans = await collectSpans(
      input.runtime.layout.session(
        input.location.userId,
        input.location.workspaceId,
        input.location.sessionId,
      ).spans,
      redactor,
    );
    const files = await collectWorkspaceFiles(
      input.location.workspaceId,
      workspace.scope.paths.files,
      input.includeFiles,
      redactor,
    );
    return {
      session: session.facts,
      spans: spans.facts,
      workspace: files,
      omitted: session.omitted + spans.omitted,
      redactor,
    };
  } finally {
    workspace.dispose();
  }
}
