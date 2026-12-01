import { antigravityTool } from './antigravity-tool.js';
/**
 * **把三家命令行各自的原生事件流翻成同一组「工具调用」动作。**
 *
 * 任务日志里 `provider` 那一类事件占了 99%（实测一条真实会话 3769 条事件里 3739 条），
 * 而其中 60% 是 `content_block_delta` —— 模型逐 token 吐出的入参分片，每条把计数推进
 * 约 9 个字节。把它们逐条摆给人看，等于用两千行噪音盖住四十次真正的工具调用。
 *
 * 这里只认**成形的那几件事**：一次调用开始了、产出了什么、结果是成功还是失败。
 * 认不出的一律交回 `undefined`，由调用方计入「已合并的流式分片」——**不是丢弃**：
 * 原始事件仍逐条留在每一步的「原始记录」里。
 *
 * 形态取自运行时所有者的 `presentation.ts`（那是同一份协议的另一个
 * 消费者，投影进对话转录）。**不 import 它**：界面包不依赖插件包，而两边读的是同一份
 * 已经落盘的事件，各自解释是接缝的正常形态。
 */
import type { ExternalProfile } from './types.js';

/** 一条观察翻出来的动作；认不出的观察翻出空数组。 */
export type ObservationAction =
  | {
      readonly type: 'tool-start';
      readonly callId: string;
      readonly name: string;
      readonly input: Readonly<Record<string, unknown>>;
    }
  | { readonly type: 'tool-output'; readonly callId: string; readonly text: string }
  | {
      readonly type: 'tool-end';
      readonly callId: string;
      readonly failed: boolean;
      readonly text: string;
    };

const NONE: readonly ObservationAction[] = [];

export function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * 任务日志里的一条 `provider` 事件 → 工具动作。先认运行时适配器已定形的 `tool` 事件
 * （`kind/phase/callId/name/input/text/status/output`，形状见运行时的
 * `providers/engine-events.ts`），再走各家原生观察——历史任务日志全是后者。
 */
export function interpretProviderEvent(
  provider: ExternalProfile['provider'],
  event: Readonly<Record<string, unknown>>,
): readonly ObservationAction[] {
  if (event.kind === 'observation') {
    return interpretObservation(provider, event.data);
  }
  if (event.kind !== 'tool' || typeof event.callId !== 'string') {
    return NONE;
  }
  const callId = event.callId;
  if (event.phase === 'start') {
    return [
      { type: 'tool-start', callId, name: String(event.name ?? ''), input: record(event.input) },
    ];
  }
  if (event.phase === 'progress') {
    return typeof event.text === 'string'
      ? [{ type: 'tool-output', callId, text: event.text }]
      : NONE;
  }
  return event.phase === 'end'
    ? [
        {
          type: 'tool-end',
          callId,
          failed: event.status === 'error',
          text: typeof event.output === 'string' ? event.output : '',
        },
      ]
    : NONE;
}

export function interpretObservation(
  provider: ExternalProfile['provider'],
  data: unknown,
): readonly ObservationAction[] {
  const value = record(data);
  if (provider === 'codex') {
    return codexObservation(value);
  }
  if (provider === 'gemini') {
    return geminiObservation(value);
  }
  if (provider === 'antigravity') {
    return antigravityObservation(value);
  }
  return claudeObservation(value);
}

function antigravityObservation(
  value: Readonly<Record<string, unknown>>,
): readonly ObservationAction[] {
  const step = record(value.step_update);
  if (
    value.event !== 'step_update' ||
    step.step_type !== 'tool' ||
    !Number.isSafeInteger(step.step_index)
  ) {
    return NONE;
  }
  const tool = record(step.tool_info);
  const callId = `agy-${String(step.step_index)}`;
  const display = antigravityTool(
    String(tool.name ?? step.tool_name ?? '外部工具'),
    record(tool.parameters),
  );
  const actions: ObservationAction[] = [
    {
      type: 'tool-start',
      callId,
      name: display.name,
      input: display.input,
    },
  ];
  if (step.state === 'DONE' || step.state === 'ERROR') {
    actions.push({
      type: 'tool-end',
      callId,
      failed: step.state === 'ERROR' || (tool.error !== undefined && tool.error !== null),
      text:
        typeof tool.output === 'string' ? tool.output : String(record(tool.error).message ?? ''),
    });
  }
  return actions;
}

function claudeObservation(value: Readonly<Record<string, unknown>>): readonly ObservationAction[] {
  if (value.type === 'tool_use' && typeof value.id === 'string') {
    return [
      {
        type: 'tool-start',
        callId: value.id,
        name: String(value.name ?? ''),
        input: record(value.input),
      },
    ];
  }
  if (value.type !== 'user') {
    return NONE;
  }
  const blocks = record(value.message).content;
  const actions: ObservationAction[] = [];
  for (const raw of Array.isArray(blocks) ? blocks : []) {
    const block = record(raw);
    if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      actions.push({
        type: 'tool-end',
        callId: block.tool_use_id,
        failed: block.is_error === true,
        text: contentText(block.content),
      });
    }
  }
  return actions;
}

/**
 * Codex 走 JSON-RPC：开始那一帧把条目包在 `params.item` 里，结束那一帧条目就是顶层值
 * （`presentation.ts` 同样这么分）。命令输出单独走 `outputDelta`，逐片追加。
 */
function codexObservation(value: Readonly<Record<string, unknown>>): readonly ObservationAction[] {
  const params = record(value.params);
  if (value.method === 'item/commandExecution/outputDelta' && typeof params.delta === 'string') {
    return [{ type: 'tool-output', callId: String(params.itemId), text: params.delta }];
  }
  const started = value.method === 'item/started';
  const item = started ? record(params.item) : value;
  if (typeof item.id !== 'string') {
    return NONE;
  }
  const descriptor = codexDescriptor(item);
  if (descriptor === undefined) {
    return NONE;
  }
  const start: ObservationAction = {
    type: 'tool-start',
    callId: item.id,
    name: descriptor.name,
    input: descriptor.input,
  };
  if (started) {
    return [start];
  }
  /*
   * **命令跑不通不算这一步失败。** 外部 Agent 会接着往下走（`presentation.ts` 里那句
   * 「命令未通过，外部 Agent 继续执行后续步骤」是同一条裁决）；只有条目本身没跑完
   * 才是失败。
   */
  const failed = item.type !== 'commandExecution' && item.status !== 'completed';
  return [start, { type: 'tool-end', callId: item.id, failed, text: descriptor.output }];
}

function codexDescriptor(item: Readonly<Record<string, unknown>>) {
  if (item.type === 'commandExecution') {
    return {
      name: 'Bash',
      input: { command: item.command } as Record<string, unknown>,
      output: String(item.aggregatedOutput ?? ''),
    };
  }
  if (item.type === 'fileChange') {
    const changes = (Array.isArray(item.changes) ? item.changes : []).map(record);
    return {
      name: 'Edit',
      input: { file_path: changes[0]?.path, changes } as Record<string, unknown>,
      output: changes.map((change) => String(change.path ?? '')).join('\n'),
    };
  }
  if (typeof item.type === 'string' && item.type.endsWith('ToolCall')) {
    return {
      name: String(item.tool ?? ''),
      input: record(item.arguments),
      output: contentText(record(item.result).content),
    };
  }
  return undefined;
}

/** Gemini 的工具名与另外两家不同，别名表与 `presentation.ts` 那份保持一致。 */
const GEMINI_ALIASES: Readonly<Record<string, string>> = {
  run_shell_command: 'Bash',
  read_file: 'Read',
  read_many_files: 'Read',
  write_file: 'Write',
  replace: 'Edit',
  search_file_content: 'Grep',
  grep_search: 'Grep',
  glob: 'Glob',
  list_directory: 'Glob',
};

function geminiObservation(value: Readonly<Record<string, unknown>>): readonly ObservationAction[] {
  const id = typeof value.tool_id === 'string' ? value.tool_id : undefined;
  if (id === undefined) {
    return NONE;
  }
  if (value.type === 'tool_use' && typeof value.tool_name === 'string') {
    return [
      {
        type: 'tool-start',
        callId: id,
        name: GEMINI_ALIASES[value.tool_name] ?? value.tool_name,
        input: record(value.parameters),
      },
    ];
  }
  if (value.type !== 'tool_result') {
    return NONE;
  }
  const output =
    typeof value.output === 'string' ? value.output : String(record(value.error).message ?? '');
  return [{ type: 'tool-end', callId: id, failed: value.status !== 'success', text: output }];
}

function contentText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (!Array.isArray(value)) {
    return '';
  }
  return value
    .map((part) => String(record(part).text ?? ''))
    .filter((text) => text !== '')
    .join('\n');
}

/**
 * **一次工具调用在折叠态那一行读起来是什么。**
 *
 * 给的是动作而不是工具名：`Bash` / `run_shell_command` 是命令行自己的内部标识，
 * 摆给用户当名词看不懂（`control/rules/user-facing-copy.md`）。原始工具名不丢，落在展开后的
 * 次级字段里。
 */
const TOOL_ACTIONS: readonly (readonly [readonly string[], string, readonly string[]])[] = [
  [['Bash', 'PowerShell'], '执行命令', ['command']],
  [['Read', 'NotebookRead'], '读取文件', ['file_path', 'absolute_path', 'path', 'notebook_path']],
  [['Write'], '写入文件', ['file_path', 'absolute_path', 'path']],
  [['Edit', 'MultiEdit', 'NotebookEdit'], '修改文件', ['file_path', 'absolute_path', 'path']],
  [['Grep', 'Glob'], '搜索', ['pattern', 'query', 'path']],
  [['WebFetch', 'WebSearch'], '检索资料', ['url', 'query', 'prompt']],
  [['Task', 'Agent'], '派出子代理', ['description', 'prompt']],
  [['TodoWrite'], '更新任务清单', []],
];

export interface ToolHeadline {
  readonly action: string;
  readonly hint: string;
}

export function toolHeadline(name: string, input: Readonly<Record<string, unknown>>): ToolHeadline {
  const matched = TOOL_ACTIONS.find(([names]) => names.includes(name));
  const keys = matched?.[2] ?? [];
  const action = matched?.[1] ?? (name === '' ? '调用工具' : `调用工具 ${name}`);
  for (const key of keys) {
    const value = input[key];
    if (typeof value === 'string' && value !== '') {
      return { action, hint: firstLine(value) };
    }
  }
  /*
   * **认不出的工具也得有摘要。**这里此前对未列在表上的工具直接交回空串，于是
   * 动态工具那一档在屏幕上只剩一个类别名。现在一律回落到第一个可读参数——
   * 「做了什么」是这一行的主语，宁可给一段参数，也不给一个光秃秃的类别。
   */
  return { action, hint: firstStringValue(input) };
}

function firstStringValue(input: Readonly<Record<string, unknown>>): string {
  for (const value of Object.values(input)) {
    const text = readableValue(value);
    if (text !== '') {
      return firstLine(text);
    }
  }
  return '';
}

/** 数组也算：Gemini 的 `read_many_files` 把路径装在 `paths` 里，取第一条即可。 */
function readableValue(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (!Array.isArray(value)) {
    return '';
  }
  return value.find((item): item is string => typeof item === 'string' && item !== '') ?? '';
}

function firstLine(text: string): string {
  const line = text.split('\n', 1)[0] ?? '';
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}
