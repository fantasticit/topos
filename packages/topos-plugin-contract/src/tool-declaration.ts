import { PluginManifestError, type PluginToolDeclaration } from './types.js';

const TOOL_KEYS = ['id', 'sessionAccess', 'title', 'icon', 'presentation'] as const;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown, name: string): string {
  return typeof value === 'string' && value.trim() !== ''
    ? value
    : fail(`${name} 必须是非空字符串。`);
}

function rejectUnknown(
  value: Record<string, unknown>,
  allowed: readonly string[],
  name: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
}

/** 与 core `TOOL_SUBJECT_MAX_FIELDS` 同值；验收包断言两边一致。 */
export const TOOL_SUBJECT_MAX_FIELDS = 4;
const SUMMARY_FIELD = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

/** 摘要规格只描述「从入参的哪几个顶层键取」，平台纯函数据此计算，不执行插件代码。 */
function summaryOf(value: unknown, name: string) {
  const summary = objectOf(value, name);
  rejectUnknown(summary, ['from', 'fields'], name);
  if (summary.from !== 'input') {
    return fail(`${name}.from 必须是 input。`);
  }
  const fields = summary.fields;
  if (
    !Array.isArray(fields) ||
    fields.length === 0 ||
    fields.length > TOOL_SUBJECT_MAX_FIELDS ||
    fields.some((field) => typeof field !== 'string' || !SUMMARY_FIELD.test(field)) ||
    new Set(fields).size !== fields.length
  ) {
    return fail(
      `${name}.fields 必须是 1–${String(TOOL_SUBJECT_MAX_FIELDS)} 个互不相同的顶层字段名。`,
    );
  }
  return Object.freeze({
    from: 'input' as const,
    fields: Object.freeze([...(fields as string[])]) as unknown as readonly [string, ...string[]],
  });
}

/** 取值只有 `true` 或缺省：写 `false` 与不写同义，留着只会让清单多一种读法。 */
function sessionAccessOf(
  value: unknown,
  name: string,
): Pick<PluginToolDeclaration, 'sessionAccess'> {
  if (value === undefined) {
    return {};
  }
  if (value !== true) {
    return fail(`${name}.sessionAccess 只能是 true 或缺省。`);
  }
  return { sessionAccess: true };
}

function toolOf(value: unknown, index: number): PluginToolDeclaration {
  const name = `toposPlugin.declares.tools[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, TOOL_KEYS, name);
  const id = stringOf(raw.id, `${name}.id`);
  const sessionAccess = sessionAccessOf(raw.sessionAccess, name);
  const presentationFields = [raw.title, raw.icon, raw.presentation];
  if (presentationFields.every((field) => field === undefined)) {
    return Object.freeze({ id, ...sessionAccess });
  }
  if (presentationFields.some((field) => field === undefined)) {
    return fail(`${name} 的 title、icon、presentation 必须同时声明。`);
  }
  const icon = objectOf(raw.icon, `${name}.icon`);
  rejectUnknown(icon, ['kind', 'name'], `${name}.icon`);
  if (icon.kind !== 'symbol') {
    return fail(`${name}.icon.kind 必须是 symbol。`);
  }
  const presentation = objectOf(raw.presentation, `${name}.presentation`);
  rejectUnknown(presentation, ['kind', 'version', 'tone', 'summary'], `${name}.presentation`);
  if (presentation.kind !== 'descriptor' || presentation.version !== 1) {
    return fail(`${name}.presentation 必须是 descriptor v1。`);
  }
  return Object.freeze({
    id,
    ...sessionAccess,
    title: stringOf(raw.title, `${name}.title`),
    icon: Object.freeze({ kind: 'symbol', name: stringOf(icon.name, `${name}.icon.name`) }),
    presentation: Object.freeze({
      kind: 'descriptor',
      version: 1,
      tone: stringOf(presentation.tone, `${name}.presentation.tone`),
      ...(presentation.summary === undefined
        ? {}
        : { summary: summaryOf(presentation.summary, `${name}.presentation.summary`) }),
    }),
  });
}

/**
 * 平台自带、插件不得占用的工具名。今天只有延迟加载的加载工具（core 的
 * `LOAD_CAPABILITY_TOOL_NAME`，`openspec/changes/topos-deferred-capabilities`）：插件占了它，
 * 模型就分不清调的是平台的加载还是插件的工具。在清单解析处拒，只影响这一个插件。
 */
export const RESERVED_TOOL_NAMES: readonly string[] = Object.freeze(['load_capability']);

export function parseToolDeclarations(value: unknown): readonly PluginToolDeclaration[] {
  if (!Array.isArray(value)) {
    return fail('toposPlugin.declares.tools 必须是数组。');
  }
  const tools = value.map(toolOf);
  const reserved = tools.find((tool) => RESERVED_TOOL_NAMES.includes(tool.id));
  if (reserved !== undefined) {
    return fail(`toposPlugin.declares.tools 不得使用平台保留的工具名 ${reserved.id}。`);
  }
  if (new Set(tools.map((tool) => tool.id)).size !== tools.length) {
    return fail('toposPlugin.declares.tools 的 id 不得重复。');
  }
  return Object.freeze(tools);
}
