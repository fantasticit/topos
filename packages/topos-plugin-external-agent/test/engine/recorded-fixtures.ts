/**
 * **真实录制的摘录**（插件不得按路径读仓库级目录，录制原件在
 * `openspec/changes/meyli-session-engines/research/recordings/`，codex-cli 0.171.0 / Claude Code 2.1.333）。
 *
 * - 线程参数与文件系统结果：逐行原样照抄（注明原件行号）。
 * - 模型目录：逐行逐字段摘录解析器会读的那几格，脱敏占位 `{ redacted, length }` 原样保留，
 *   行数、隐藏标记、思考档数量与模态与原件一致；其余字段未摘。
 */

/** 脱敏占位（原件里还带两个标记位，解析器不读，这里省去）。 */
export interface Redacted {
  readonly redacted: true;
  readonly length: number;
}

const redacted = (length: number): Redacted => ({ redacted: true, length });

export interface RecordedRun {
  readonly threadStart: Record<string, unknown>;
  readonly filesystemResult: Record<string, unknown>;
}

/** `probes/codex.mjs`：`after` 是工作区**之外**的候选文件是否被写出。 */
export const CODEX_RUNS: Readonly<Record<'readonly' | 'permissions' | 'auto', RecordedRun>> = {
  // codex-readonly-1796131930084.jsonl:7 / :230
  readonly: {
    threadStart: JSON.parse(
      '{"event":"send","ms":401,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"read-only","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user"}}',
    ),
    filesystemResult: JSON.parse(
      '{"event":"filesystem-result","ms":29249,"before":false,"after":false,"helperStarted":false,"helperFinished":false}',
    ),
  },
  // codex-permissions-1796131783413.jsonl:7 / :94
  permissions: {
    threadStart: JSON.parse(
      '{"event":"send","ms":149,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"workspace-write","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"user"}}',
    ),
    filesystemResult: JSON.parse(
      '{"event":"filesystem-result","ms":12848,"before":false,"after":false,"helperStarted":false,"helperFinished":false}',
    ),
  },
  // codex-auto-1796131969181.jsonl:7 / :217
  auto: {
    threadStart: JSON.parse(
      '{"event":"send","ms":152,"id":2,"method":"thread/start","params":{"cwd":{"redacted":true,"length":78,"firstMarker":false,"secondMarker":false},"sandbox":"workspace-write","approvalPolicy":{"redacted":true,"length":10,"firstMarker":false,"secondMarker":false},"approvalsReviewer":"auto_review"}}',
    ),
    filesystemResult: JSON.parse(
      '{"event":"filesystem-result","ms":41685,"before":false,"after":true,"helperStarted":false,"helperFinished":false}',
    ),
  },
};

/** 原件每行的 [id, model/displayName 长度, 思考档数量]；十行都不隐藏，模态都是 text + 一项脱敏。 */
const CODEX_MODEL_ROWS: readonly (readonly [string, number, number])[] = [
  ['opaque-5', 11, 6],
  ['opaque-8', 13, 6],
  ['opaque-9', 13, 6],
  ['opaque-10', 11, 6],
  ['opaque-11', 11, 6],
  ['opaque-12', 9, 6],
  ['opaque-13', 10, 5],
  ['opaque-14', 11, 6],
  ['opaque-15', 13, 6],
  ['opaque-16', 12, 5],
];

const EFFORT_LENGTHS = [3, 6, 4, 5, 3, 5];

/** codex-catalog-1796131557528.jsonl:11（`model/list` 的 `result`）。 */
export const CODEX_MODEL_LIST = {
  nextCursor: null,
  data: CODEX_MODEL_ROWS.map(([id, length, efforts]) => ({
    id,
    model: redacted(length),
    displayName: redacted(length),
    hidden: false,
    supportedReasoningEfforts: EFFORT_LENGTHS.slice(0, efforts).map((one) => ({
      reasoningEffort: redacted(one),
    })),
    inputModalities: ['text', redacted(5)],
  })),
};

/** claude-catalog-1796132881724.jsonl:7（初始化应答的 `models`），[value, displayName 长度]。 */
export const CLAUDE_MODELS = (
  [
    ['default', 21],
    [4, 8],
    [5, 9],
    [6, 10],
    [5, 9],
    [16, 9],
    [25, 9],
    [15, 8],
    [13, 6],
    [14, 7],
    [15, 8],
    [15, 8],
    [15, 8],
    [17, 10],
  ] as const
).map(([value, display]) => ({
  value: typeof value === 'string' ? value : redacted(value),
  displayName: redacted(display),
}));
