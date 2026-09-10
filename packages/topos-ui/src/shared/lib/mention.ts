/**
 * 技能 / 专家 / 文件 mention 的唯一文法。
 *
 * 提交给模型、写入用户消息、历史 hydrate：同一串 `@kind{body}`。
 * Tiptap 节点的 renderText 必须吐这里的 serialize，投影不得另包文案。
 */
export const MENTION_KINDS = ['skill', 'expert', 'file', 'agent'] as const;
export type MentionKind = (typeof MENTION_KINDS)[number];

export interface Mention {
  readonly kind: MentionKind;
  readonly id: string;
  readonly label: string;
}

export interface MentionSpan {
  readonly mention: Mention;
  readonly start: number;
  readonly end: number;
}

export type MentionSegment =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'mention'; readonly mention: Mention };

const TOKEN = /@(skill|expert|file|agent)\{([^}]*)\}/g;

export function sanitizeMentionPart(value: string): string {
  return value.replace(/[{}|]/g, '');
}

/**
 * **标识与名字分开写的那几种。**
 *
 * `skill` 不在里面：技能的标识本身就是用户在斜杠菜单里打的那个词，两截一模一样。
 * 其余三种的标识都是内部的（`local-claude-code`、`uploads/a.txt`、一个 uuid），
 * 不带名字写出去，等于把名字在序列化那一步就丢掉——之后任何一处再想显示人话都无米可炊。
 */
const LABELLED_KINDS: ReadonlySet<MentionKind> = new Set(['file', 'agent', 'expert']);

export function serializeMention(mention: Mention): string {
  const id = sanitizeMentionPart(mention.id);
  const label = sanitizeMentionPart(mention.label);
  if (id === '') {
    return '';
  }
  if (!LABELLED_KINDS.has(mention.kind) || label === id) {
    return `@${mention.kind}{${id}}`;
  }
  return `@${mention.kind}{${id}|${label}}`;
}

export function parseMentions(text: string): readonly MentionSpan[] {
  const spans: MentionSpan[] = [];
  TOKEN.lastIndex = 0;
  for (const match of text.matchAll(TOKEN)) {
    const kind = match[1] as MentionKind;
    const body = match[2] ?? '';
    const mention = mentionFromBody(kind, body);
    const start = match.index;
    if (mention === undefined || start === undefined) {
      continue;
    }
    spans.push({ mention, start, end: start + match[0].length });
  }
  return spans;
}

export function segmentsOf(text: string): readonly MentionSegment[] {
  const spans = parseMentions(text);
  const parts: MentionSegment[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      parts.push({ type: 'text', text: text.slice(cursor, span.start) });
    }
    parts.push({ type: 'mention', mention: span.mention });
    cursor = span.end;
  }
  if (cursor < text.length) {
    parts.push({ type: 'text', text: text.slice(cursor) });
  }
  return parts;
}

function mentionFromBody(kind: MentionKind, body: string): Mention | undefined {
  if (body === '') {
    return undefined;
  }
  if (!LABELLED_KINDS.has(kind)) {
    return { kind, id: body, label: body };
  }
  const bar = body.indexOf('|');
  const id = bar === -1 ? body : body.slice(0, bar);
  const label = bar === -1 ? body : body.slice(bar + 1);
  if (id === '') {
    return undefined;
  }
  return { kind, id, label: label === '' ? id : label };
}

/**
 * 把一段带引用的文本收成**人话**：`@expert{local-claude-code|Claude Code}` → `@Claude Code`。
 *
 * 用在画不出芯片的地方——提示气泡的标题、`aria-label`、窗口标题这些只吃字符串的口子。
 * 那些地方直接摆原文的下场是用户读到 `@expert{local-claude-code}` 这种内部记法
 * （`rules/user-facing-copy.md` 禁令一：内部标识不许当名词抛给用户），而读屏软件会把
 * 那串花括号一个字符一个字符念出来。
 *
 * **`@` 留着**：它说的是"这一句点了名"，去掉之后标签就与普通词没有分别。
 */
export function mentionPlainText(text: string): string {
  return segmentsOf(text)
    .map((segment) => (segment.type === 'text' ? segment.text : `@${segment.mention.label}`))
    .join('');
}
