/**
 * **从已脱敏的真实录制派生回放夹具。**
 *
 * 录制在 `openspec/changes/meyli-session-engines/research/recordings/`，由
 * `research/probes/common.mjs` 脱敏：自由文本换成 `{redacted, length, firstMarker, secondMarker}`，
 * 不在协议字段白名单里的键名换成 `field-<sha256(键名) 前 12 位>`。这里按三条规则还原，
 * **不提交任何原始 CLI 输出**：
 *
 *  1. 自由文本 → 同长度的合成字符串（内容只由长度和行号决定，可重放）。
 *  2. 哈希键名 → 只在候选键名的 sha256 前缀与之相等时还原（可验算，不靠猜）。
 *  3. 被脱敏的枚举值 → 只在调用方给出的 schema/SDK 枚举里**按长度唯一**时还原，
 *     不唯一就保持合成字符串（这一格对回放不起作用）。
 *
 * 文件以 sha256 指纹锁定；录制被改写时用例直接报错，而不是静默换了输入。
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

interface Redacted {
  readonly redacted: true;
  readonly length: number;
}

export interface RecordedLine {
  readonly line: number;
  readonly event: string;
  readonly data: unknown;
}

export interface RehydrateOptions {
  /** 被哈希的键名候选；只有哈希相等才还原。 */
  readonly fields?: readonly string[];
  /**
   * 被脱敏的枚举值候选，键是「父对象里的字段名」。值按长度唯一匹配才还原。
   * 形状判别（同长度多候选时）由 `shape` 给出。
   */
  readonly enums?: Readonly<Record<string, readonly string[]>>;
  /** 同长度有多个候选时，按所在对象的形状裁决；返回 undefined 表示不还原。 */
  readonly shape?: (
    key: string,
    owner: Readonly<Record<string, unknown>>,
    length: number,
  ) => string | undefined;
}

const RECORDING_DIRS = [['openspec', 'changes', 'meyli-session-engines', 'research', 'recordings']];

function repositoryRoot(): string {
  let dir = path.resolve(__dirname);
  while (!existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error('找不到仓库根目录');
    }
    dir = parent;
  }
  return dir;
}

/** 变更归档后录制会挪进 `openspec/changes/archive/<日期>-meyli-session-engines/`，两处都找。 */
function recordingPath(file: string): string {
  const root = repositoryRoot();
  const archive = path.join(root, 'openspec', 'changes', 'archive');
  const archived = existsSync(archive)
    ? readdirSync(archive)
        .filter((name) => name.endsWith('meyli-session-engines'))
        .map((name) => path.join(archive, name, 'research', 'recordings'))
    : [];
  for (const dir of [...RECORDING_DIRS.map((parts) => path.join(root, ...parts)), ...archived]) {
    const candidate = path.join(dir, file);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`找不到录制 ${file}`);
}

export function hashedField(name: string): string {
  return `field-${createHash('sha256').update(name).digest('hex').slice(0, 12)}`;
}

function isRedacted(value: unknown): value is Redacted {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { redacted?: unknown }).redacted === true &&
    typeof (value as { length?: unknown }).length === 'number'
  );
}

/** 合成文本：只由行号、字段名和长度决定，能重放、不像任何真实输出。 */
function synthetic(line: number, key: string, length: number): string {
  const seed = `[${line}:${key}]`;
  return seed.repeat(Math.ceil(length / seed.length) + 1).slice(0, length);
}

function restoreEnum(
  options: RehydrateOptions,
  key: string,
  owner: Readonly<Record<string, unknown>>,
  length: number,
): string | undefined {
  const byShape = options.shape?.(key, owner, length);
  if (byShape !== undefined) {
    return byShape;
  }
  const candidates = (options.enums?.[key] ?? []).filter((value) => value.length === length);
  return candidates.length === 1 ? candidates[0] : undefined;
}

function rehydrateValue(
  value: unknown,
  line: number,
  key: string,
  owner: Readonly<Record<string, unknown>>,
  options: RehydrateOptions,
): unknown {
  if (isRedacted(value)) {
    return restoreEnum(options, key, owner, value.length) ?? synthetic(line, key, value.length);
  }
  if (Array.isArray(value)) {
    return value.map((item) => rehydrateValue(item, line, key, owner, options));
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const source = value as Record<string, unknown>;
  const renamed: Record<string, unknown> = {};
  for (const [name, child] of Object.entries(source)) {
    const restored = (options.fields ?? []).find((field) => hashedField(field) === name);
    renamed[restored ?? name] = child;
  }
  const result: Record<string, unknown> = {};
  for (const [name, child] of Object.entries(renamed)) {
    result[name] = rehydrateValue(child, line, name, renamed, options);
  }
  return result;
}

/**
 * Claude 内容块的 `type` 同长度有歧义（`tool_use` 与 `thinking` 都是 8），按块的形状裁决：
 * `BetaToolUseBlock` 带 `id/name/input`，`BetaThinkingBlock` 带 `thinking/signature`，
 * `BetaToolResultBlockParam` 带 `tool_use_id`（`@anthropic-ai/sdk` 1.15.0
 * `resources/beta/messages/messages.d.ts` 6195、5412、5992 行）。
 */
export function claudeShape(
  key: string,
  owner: Readonly<Record<string, unknown>>,
  length: number,
): string | undefined {
  if (key !== 'type') {
    return undefined;
  }
  if (length === 8 && 'name' in owner && 'input' in owner && 'id' in owner) {
    return 'tool_use';
  }
  if (length === 8 && 'thinking' in owner) {
    return 'thinking';
  }
  return length === 11 && 'tool_use_id' in owner ? 'tool_result' : undefined;
}

/** 第一版录制（没有 `schemaVersion`）把载荷平铺在信封上；新版收在 `data` 里。 */
function flatPayload(row: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).filter(
      ([key]) => key !== 'event' && key !== 'ms' && key !== 'schemaVersion',
    ),
  );
}

/**
 * 还原录制里的一行（原件行号 `line` 决定合成文本）。照抄进测试目录的摘录也经它还原，
 * 与按文件读的回放走同一套规则。
 */
export function rehydrateRecordedLine(
  text: string,
  line: number,
  options: RehydrateOptions = {},
): RecordedLine {
  const row = JSON.parse(text) as Record<string, unknown>;
  return {
    line,
    event: String(row.event),
    data: rehydrateValue(row.data ?? flatPayload(row), line, '', {}, options),
  };
}

/** 读一份录制并核对指纹，逐行还原 `data`。 */
export function loadRecording(
  file: string,
  sha256: string,
  options: RehydrateOptions = {},
): RecordedLine[] {
  const bytes = readFileSync(recordingPath(file));
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== sha256) {
    throw new Error(`录制 ${file} 指纹不符：${actual}`);
  }
  return bytes
    .toString('utf8')
    .split('\n')
    .flatMap((text, index) =>
      text.trim() === '' ? [] : [rehydrateRecordedLine(text, index + 1, options)],
    );
}
