/**
 * **Codex 的向用户提问与扩展服务征询 → 平台提问卡（E5）。**
 *
 * 字段出处是 `openspec/changes/meyli-session-engines/research/codex-schema/`：
 *  - `ToolRequestUserInputParams.json`：`questions[]` 每道有 `id`、`question`、`isOther`（允许自填）、
 *    `isSecret`、`options[].label`；答复 `ToolRequestUserInputResponse.json` 是
 *    `{ answers: { [id]: { answers: string[] } } }`。没答上回空 `answers`（引擎据此知道用户没答）。
 *    带 `isSecret` 的题整次不出卡：平台提问卡会把答案原样记进对话，密文不能这样收。
 *  - `McpServerElicitationRequestParams.json`：`url` 档出带链接的提问卡（界面已有「已完成 / 取消」）；
 *    `form` 档逐字段出卡，只接字符串、单选枚举与数字字段，答复 `{ action: 'accept', content }`。
 *    布尔、多选数组字段需要「是 / 否」一类新文字或新控件，属 B 期，整次按协议拒绝（`decline`）。
 *    `openai/form` 等私有档同样拒绝。取消回 `cancel`，无通道回 `decline`。
 *
 * 平台还在停着卡时原生侧先行结算（`signal` 中止），调用方不再回复。
 */
import type { ProviderPermissionPort } from '../ports.js';
import type { CodexServerRequest } from './codex-host.js';
import {
  askEngineQuestions,
  type EngineQuestion,
  type EngineQuestionsOutcome,
} from './engine-questions.js';
import { protocolAnswer, type ServerAnswer } from './json-rpc.js';
import { record } from './shared.js';

export const CODEX_USER_INPUT = 'item/tool/requestUserInput';
export const CODEX_ELICITATION = 'mcpServer/elicitation/request';

const DECLINE: ServerAnswer = { result: { action: 'decline' } };

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function labels(options: unknown): string[] {
  return (Array.isArray(options) ? options : []).flatMap((option) => {
    const label = text(record(option).label);
    return label === undefined ? [] : [label];
  });
}

async function userInput(
  port: ProviderPermissionPort,
  params: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ServerAnswer> {
  const raw = (Array.isArray(params.questions) ? params.questions : []).map(record);
  const ids = raw.map((question) => text(question.id));
  const questions = raw.map((question): EngineQuestion | undefined => {
    const prompt = text(question.question);
    return prompt === undefined || question.isSecret === true
      ? undefined
      : {
          prompt,
          options: labels(question.options),
          allowCustom: question.isOther === true,
          multiple: false,
        };
  });
  if (raw.length === 0 || questions.includes(undefined) || ids.includes(undefined)) {
    return { result: { answers: {} } };
  }
  const outcome = await askEngineQuestions(port, questions as EngineQuestion[], signal);
  if (outcome.kind !== 'answered') {
    return { result: { answers: {} } };
  }
  return {
    result: {
      answers: Object.fromEntries(
        ids.map((id, index) => [id, { answers: [...outcome.answers[index]!] }]),
      ),
    },
  };
}

interface FormField {
  readonly key: string;
  readonly question: EngineQuestion;
  /** 把作答原文换成字段要的值；换不了（不是数）交回 `undefined`。 */
  readonly value: (answer: string) => unknown;
}

function enumOptions(schema: Record<string, unknown>): readonly [string[], string[]] | undefined {
  if (Array.isArray(schema.enum)) {
    const values = schema.enum.filter((value): value is string => typeof value === 'string');
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : values;
    return [values, values.map((value, index) => text(names[index]) ?? value)];
  }
  if (Array.isArray(schema.oneOf)) {
    const options = schema.oneOf.map(record).filter((option) => typeof option.const === 'string');
    return [
      options.map((option) => option.const as string),
      options.map((option) => text(option.title) ?? (option.const as string)),
    ];
  }
  return undefined;
}

function numberValue(integer: boolean): (answer: string) => unknown {
  return (answer) => {
    const parsed = Number(answer);
    return Number.isFinite(parsed) && (!integer || Number.isInteger(parsed)) ? parsed : undefined;
  };
}

function fieldOf(
  key: string,
  schema: Record<string, unknown>,
  prompt: string,
): FormField | undefined {
  const defaultValue = schema.default;
  const base = {
    prompt,
    allowCustom: false,
    multiple: false,
    ...(typeof defaultValue === 'string' || typeof defaultValue === 'number'
      ? { defaultValue: String(defaultValue) }
      : {}),
  };
  const choices = schema.type === 'string' ? enumOptions(schema) : undefined;
  if (choices !== undefined) {
    const [values, names] = choices;
    return {
      key,
      question: { ...base, options: names },
      value: (answer) => values[names.indexOf(answer)],
    };
  }
  if (schema.type === 'string') {
    return { key, question: { ...base, options: [] }, value: (answer) => answer };
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return {
      key,
      question: { ...base, options: [] },
      value: numberValue(schema.type === 'integer'),
    };
  }
  return undefined;
}

/** 表单字段 → 逐题；有接不了的字段交回 `undefined`（整次拒绝）。 */
function formFields(params: Record<string, unknown>): FormField[] | undefined {
  const message = text(params.message) ?? '';
  const entries = Object.entries(record(record(params.requestedSchema).properties));
  const fields = entries.map(([key, raw]) => {
    const schema = record(raw);
    const label = text(schema.title) ?? text(schema.description) ?? key;
    const prompt =
      entries.length === 1 && message !== ''
        ? message
        : [message, label].filter(Boolean).join('\n');
    return fieldOf(key, schema, prompt);
  });
  return fields.length === 0 || fields.includes(undefined) ? undefined : (fields as FormField[]);
}

function elicitationAnswer(outcome: EngineQuestionsOutcome['kind']): ServerAnswer {
  return outcome === 'cancelled' ? { result: { action: 'cancel' } } : DECLINE;
}

async function elicitation(
  port: ProviderPermissionPort,
  params: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ServerAnswer> {
  // 带审批类别的征询是工具调用审批换了个壳（如 `mcp_tool_call`）：不能经提问卡点「完成」就放行，
  // 照旧拒绝，审批只走平台闸门。
  if (record(params._meta).codex_approval_kind !== undefined) {
    return DECLINE;
  }
  const message = text(params.message);
  const url = text(params.url);
  if (params.mode === 'url' && message !== undefined && url !== undefined) {
    let reply;
    try {
      reply = await port.question({ type: 'input', prompt: message, url }, signal);
    } catch {
      return DECLINE;
    }
    return reply.outcome === 'answered'
      ? { result: { action: 'accept' } }
      : elicitationAnswer(reply.outcome);
  }
  const fields = params.mode === 'form' ? formFields(params) : undefined;
  if (fields === undefined) {
    return DECLINE;
  }
  const outcome = await askEngineQuestions(
    port,
    fields.map((field) => field.question),
    signal,
  );
  if (outcome.kind !== 'answered') {
    return elicitationAnswer(outcome.kind);
  }
  const content: Record<string, unknown> = {};
  for (const [index, field] of fields.entries()) {
    const value = field.value(outcome.answers[index]![0]!);
    if (value === undefined) {
      return DECLINE;
    }
    content[field.key] = value;
  }
  return { result: { action: 'accept', content } };
}

/** 是提问类请求就经平台提问卡作答；不是交回 `undefined`，由审批映射接着处理。 */
export function codexQuestionAnswer(
  request: CodexServerRequest,
): Promise<ServerAnswer> | undefined {
  if (request.method !== CODEX_USER_INPUT && request.method !== CODEX_ELICITATION) {
    return undefined;
  }
  const port = request.permission;
  // 没有端口（只读、自动、完全放行档，召唤与成员任务）或会话已不归本插件：照旧按协议答复。
  if (port === undefined || !port.owned()) {
    return Promise.resolve(protocolAnswer(request.method));
  }
  return request.method === CODEX_USER_INPUT
    ? userInput(port, request.params, request.signal)
    : elicitation(port, request.params, request.signal);
}
