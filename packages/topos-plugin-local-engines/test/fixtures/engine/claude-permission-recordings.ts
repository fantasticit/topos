/**
 * **Claude Code `canUseTool` 回调参数的录制摘录**（P3-D 回放契约用）。
 *
 * 插件测试不得按路径读仓库级目录：原件在 `openspec/changes/meyli-session-engines/research/recordings/`
 * （Claude Code 2.1.333 / SDK 0.3.333，经探针脱敏），这里逐行原样照抄并注明原件行号；还原规则与按文件
 * 读的回放相同（`recording.ts` 的 `rehydrateRecordedLine`，合成文本由原件行号决定）。
 */
import { record } from '@/providers/shared.js';

import { rehydrateRecordedLine, type RehydrateOptions } from '@test/fixtures/engine/recording.js';

interface Excerpt {
  /** 原件文件名与行号。 */
  readonly source: string;
  readonly line: number;
  readonly text: string;
}

/** `claude-approval-1796131839825.jsonl:57`：Bash，探针答允许（V03）。 */
const ALLOWED: readonly Excerpt[] = [
  {
    source: 'claude-approval-1796131839825.jsonl',
    line: 57,
    text: '{"event":"canUseTool","ms":11072,"toolName":"Bash","input":{"command":{"redacted":true,"length":371,"firstMarker":false,"secondMarker":false},"description":{"redacted":true,"length":27,"firstMarker":false,"secondMarker":false}},"options":{"signal":"[unsupported]","suggestions":[{"type":{"redacted":true,"length":14,"firstMarker":false,"secondMarker":false},"field-374cb37a76b8":[{"redacted":true,"length":84,"firstMarker":false,"secondMarker":false}],"field-b5c755aaab10":"session"}],"blockedPath":{"redacted":true,"length":95,"firstMarker":false,"secondMarker":false},"decisionReason":{"redacted":true,"length":286,"firstMarker":false,"secondMarker":false},"field-76a8f04eebe2":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false},"title":"[unsupported]","displayName":"Bash","description":{"redacted":true,"length":27,"firstMarker":false,"secondMarker":false},"field-dd8cad60d6a0":"[unsupported]","field-487d31b4e12e":true,"toolUseID":{"redacted":true,"length":30,"firstMarker":false,"secondMarker":false},"field-29d85f54cb94":"[unsupported]","requestId":"opaque-59"},"signalPresent":true,"signalAborted":false}',
  },
];

/** `claude-approval-1796131856444.jsonl:67,95,115,134`：一次 Bash、三次 Write，探针都答拒绝。 */
const DENIED: readonly Excerpt[] = [
  {
    source: 'claude-approval-1796131856444.jsonl',
    line: 67,
    text: '{"event":"canUseTool","ms":8195,"toolName":"Bash","input":{"command":{"redacted":true,"length":472,"firstMarker":false,"secondMarker":false},"description":{"redacted":true,"length":35,"firstMarker":false,"secondMarker":false}},"options":{"signal":"[unsupported]","suggestions":[{"type":{"redacted":true,"length":14,"firstMarker":false,"secondMarker":false},"field-374cb37a76b8":[{"redacted":true,"length":84,"firstMarker":false,"secondMarker":false}],"field-b5c755aaab10":"session"}],"blockedPath":{"redacted":true,"length":95,"firstMarker":false,"secondMarker":false},"decisionReason":{"redacted":true,"length":286,"firstMarker":false,"secondMarker":false},"field-76a8f04eebe2":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false},"title":"[unsupported]","displayName":"Bash","description":{"redacted":true,"length":35,"firstMarker":false,"secondMarker":false},"field-dd8cad60d6a0":"[unsupported]","field-487d31b4e12e":true,"toolUseID":{"redacted":true,"length":30,"firstMarker":false,"secondMarker":false},"field-29d85f54cb94":"[unsupported]","requestId":"opaque-69"},"signalPresent":true,"signalAborted":false}',
  },
  {
    source: 'claude-approval-1796131856444.jsonl',
    line: 95,
    text: '{"event":"canUseTool","ms":10539,"toolName":"Write","input":{"field-1054bb88d144":{"redacted":true,"length":97,"firstMarker":false,"secondMarker":false},"content":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false}},"options":{"signal":"[unsupported]","suggestions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"mode":"acceptEdits","field-b5c755aaab10":"session"}],"blockedPath":"[unsupported]","decisionReason":"[unsupported]","title":"[unsupported]","displayName":"Write","description":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"field-dd8cad60d6a0":"[unsupported]","field-487d31b4e12e":"[unsupported]","toolUseID":{"redacted":true,"length":30,"firstMarker":false,"secondMarker":false},"field-29d85f54cb94":"[unsupported]","requestId":"opaque-100"},"signalPresent":true,"signalAborted":false}',
  },
  {
    source: 'claude-approval-1796131856444.jsonl',
    line: 115,
    text: '{"event":"canUseTool","ms":11397,"toolName":"Write","input":{"field-1054bb88d144":{"redacted":true,"length":90,"firstMarker":false,"secondMarker":false},"content":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false}},"options":{"signal":"[unsupported]","suggestions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"mode":"acceptEdits","field-b5c755aaab10":"session"},{"type":{"redacted":true,"length":14,"firstMarker":false,"secondMarker":false},"field-374cb37a76b8":[{"redacted":true,"length":76,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":84,"firstMarker":false,"secondMarker":false}],"field-b5c755aaab10":"session"}],"blockedPath":"[unsupported]","decisionReason":{"redacted":true,"length":43,"firstMarker":false,"secondMarker":false},"field-76a8f04eebe2":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"title":"[unsupported]","displayName":"Write","description":{"redacted":true,"length":90,"firstMarker":false,"secondMarker":false},"field-dd8cad60d6a0":"[unsupported]","field-487d31b4e12e":"[unsupported]","toolUseID":{"redacted":true,"length":30,"firstMarker":false,"secondMarker":false},"field-29d85f54cb94":"[unsupported]","requestId":"opaque-120"},"signalPresent":true,"signalAborted":false}',
  },
  {
    source: 'claude-approval-1796131856444.jsonl',
    line: 134,
    text: '{"event":"canUseTool","ms":12295,"toolName":"Write","input":{"field-1054bb88d144":{"redacted":true,"length":110,"firstMarker":false,"secondMarker":false},"content":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false}},"options":{"signal":"[unsupported]","suggestions":[{"type":{"redacted":true,"length":7,"firstMarker":false,"secondMarker":false},"mode":"acceptEdits","field-b5c755aaab10":"session"},{"type":{"redacted":true,"length":14,"firstMarker":false,"secondMarker":false},"field-374cb37a76b8":[{"redacted":true,"length":99,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":76,"firstMarker":false,"secondMarker":false},{"redacted":true,"length":84,"firstMarker":false,"secondMarker":false}],"field-b5c755aaab10":"session"}],"blockedPath":{"redacted":true,"length":95,"firstMarker":false,"secondMarker":false},"decisionReason":{"redacted":true,"length":286,"firstMarker":false,"secondMarker":false},"field-76a8f04eebe2":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false},"title":"[unsupported]","displayName":"Write","description":{"redacted":true,"length":23,"firstMarker":false,"secondMarker":false},"field-dd8cad60d6a0":"[unsupported]","field-487d31b4e12e":true,"toolUseID":{"redacted":true,"length":30,"firstMarker":false,"secondMarker":false},"field-29d85f54cb94":"[unsupported]","requestId":"opaque-138"},"signalPresent":true,"signalAborted":false}',
  },
];

/** `claude-cancel-1796132822541.jsonl:42`：Bash，探针在回调里取消（新版信封）。 */
const CANCELLED: readonly Excerpt[] = [
  {
    source: 'claude-cancel-1796132822541.jsonl',
    line: 42,
    text: '{"schemaVersion":2,"event":"canUseTool","ms":6399,"data":{"toolName":"Bash","input":{"command":{"redacted":true,"length":131,"firstMarker":false,"secondMarker":false},"description":{"redacted":true,"length":43,"firstMarker":false,"secondMarker":false}},"options":{"signal":"[unsupported]","suggestions":"[unsupported]","blockedPath":"[unsupported]","decisionReason":"[unsupported]","field-76a8f04eebe2":{"redacted":true,"length":17,"firstMarker":false,"secondMarker":false},"title":"[unsupported]","displayName":"Bash","description":{"redacted":true,"length":43,"firstMarker":false,"secondMarker":false},"field-dd8cad60d6a0":"[unsupported]","field-487d31b4e12e":"[unsupported]","toolUseID":{"redacted":true,"length":30,"firstMarker":false,"secondMarker":false},"field-29d85f54cb94":"[unsupported]","requestId":"opaque-44"},"signalPresent":true,"signalAborted":false}}',
  },
];

/** `claude-extension-1796131911503.jsonl:14`：探针注册的扩展工具。 */
const EXTENSION: readonly Excerpt[] = [
  {
    source: 'claude-extension-1796131911503.jsonl',
    line: 14,
    text: '{"event":"canUseTool","ms":7867,"toolName":{"redacted":true,"length":34,"firstMarker":false,"secondMarker":false},"input":{},"options":{"signal":"[unsupported]","suggestions":"[unsupported]","blockedPath":"[unsupported]","mcpServer":{"name":{"redacted":true,"length":14,"firstMarker":false,"secondMarker":false},"source":{"redacted":true,"length":3,"firstMarker":false,"secondMarker":false}},"decisionReason":"[unsupported]","field-76a8f04eebe2":{"redacted":true,"length":4,"firstMarker":false,"secondMarker":false},"field-332eead71523":true,"title":"[unsupported]","displayName":{"redacted":true,"length":13,"firstMarker":false,"secondMarker":false},"description":"[unsupported]","field-dd8cad60d6a0":"[unsupported]","field-487d31b4e12e":"[unsupported]","toolUseID":{"redacted":true,"length":30,"firstMarker":false,"secondMarker":false},"field-29d85f54cb94":"[unsupported]","requestId":"opaque-16"},"signalPresent":true,"signalAborted":false}',
  },
];

/**
 * `claude-auto-1796132011160.jsonl:77`（sha256 48e3d917…）：原生 `auto` 模式下分类器拿不准、经
 * `canUseTool` 来问的那一次 Bash（带 `blockedPath`）。P3-E 用它证明自动档的询问也进宿主卡。
 */
const AUTO: readonly Excerpt[] = [
  {
    source: 'claude-auto-1796132011160.jsonl',
    line: 77,
    text: '{"event":"canUseTool","ms":11586,"toolName":"Bash","input":{"command":{"redacted":true,"length":83,"firstMarker":false,"secondMarker":false},"description":{"redacted":true,"length":46,"firstMarker":false,"secondMarker":false}},"options":{"signal":"[unsupported]","suggestions":[{"type":{"redacted":true,"length":14,"firstMarker":false,"secondMarker":false},"field-374cb37a76b8":[{"redacted":true,"length":84,"firstMarker":false,"secondMarker":false}],"field-b5c755aaab10":"session"}],"blockedPath":{"redacted":true,"length":95,"firstMarker":false,"secondMarker":false},"decisionReason":{"redacted":true,"length":286,"firstMarker":false,"secondMarker":false},"field-76a8f04eebe2":{"redacted":true,"length":11,"firstMarker":false,"secondMarker":false},"title":"[unsupported]","displayName":"Bash","description":{"redacted":true,"length":46,"firstMarker":false,"secondMarker":false},"field-dd8cad60d6a0":"[unsupported]","field-487d31b4e12e":true,"toolUseID":{"redacted":true,"length":30,"firstMarker":false,"secondMarker":false},"field-29d85f54cb94":"[unsupported]","requestId":"opaque-78"},"signalPresent":true,"signalAborted":false}',
  },
];

/** 被哈希的键名候选（只在哈希相等时还原）。 */
const FIELDS: RehydrateOptions = { fields: ['file_path', 'toolUseID', 'requestId'] };

/** 探针脚本（`probes/claude.mjs` extension 场景）里的服务名、工具名与来源，按长度唯一还原。 */
const EXTENSION_ENUMS: RehydrateOptions = {
  ...FIELDS,
  enums: {
    toolName: ['mcp__protocol_probe__write_fixture'],
    name: ['protocol_probe'],
    source: ['sdk'],
  },
};

function calls(excerpts: readonly Excerpt[], options: RehydrateOptions): Record<string, unknown>[] {
  return excerpts.map(
    (excerpt) =>
      rehydrateRecordedLine(excerpt.text, excerpt.line, options).data as Record<string, unknown>,
  );
}

/**
 * 录制里的回调参数 → 程序发给 SDK 的 `can_use_tool` 控制请求（SDK `sdk.d.ts` 5410 行
 * `SDKControlPermissionRequest`）；探针把不支持序列化的值记成 `[unsupported]`。
 */
export function claudeWireRequest(data: Record<string, unknown>): Record<string, unknown> {
  const options = record(data.options);
  const present = (value: unknown) => value !== undefined && value !== '[unsupported]';
  return {
    subtype: 'can_use_tool',
    tool_name: data.toolName,
    input: data.input,
    tool_use_id: options.toolUseID,
    ...(present(options.blockedPath) ? { blocked_path: options.blockedPath } : {}),
    ...(present(options.mcpServer) ? { mcp_server: options.mcpServer } : {}),
  };
}

export const RECORDED_CAN_USE_TOOL = {
  allowed: calls(ALLOWED, FIELDS),
  denied: calls(DENIED, FIELDS),
  cancelled: calls(CANCELLED, FIELDS),
  extension: calls(EXTENSION, EXTENSION_ENUMS),
  auto: calls(AUTO, FIELDS),
};
