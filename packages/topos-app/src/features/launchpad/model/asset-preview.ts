/**
 * 资产正文给人看的那一面。
 *
 * 带 YAML 头的 markdown 资产：预览只渲染头后面的正文，头本身不是给人读的。
 * 专家是一份 JSON：预览拆成字段，认不出的键原样列出——丢掉等于把配置藏起来。
 */

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

export function markdownBodyOf(text: string): string {
  const stripped = text.replace(FRONTMATTER, '');
  return stripped.trim() === '' ? text : stripped;
}

export interface ExpertField {
  readonly key: string;
  readonly value: string;
}

export interface ExpertPreview {
  readonly name: string | undefined;
  readonly description: string | undefined;
  readonly tools: readonly string[];
  readonly tier: string | undefined;
  readonly mode: string | undefined;
  readonly extras: readonly ExpertField[];
}

const KNOWN = new Set(['name', 'description', 'tools', 'tier', 'mode']);

export function expertPreviewOf(body: string): ExpertPreview | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  return {
    name: stringOf(record.name),
    description: stringOf(record.description),
    tools: stringsOf(record.tools),
    tier: stringOf(record.tier),
    mode: stringOf(record.mode),
    extras: Object.entries(record)
      .filter(([key]) => !KNOWN.has(key))
      .map(([key, value]) => ({ key, value: stringify(value) })),
  };
}

export function prettyJsonOf(body: string): string | undefined {
  try {
    return JSON.stringify(JSON.parse(body) as unknown, null, 2);
  } catch {
    return undefined;
  }
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function stringsOf(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function stringify(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return JSON.stringify(value);
}
