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

/**
 * 这套文法的正则，从种类表现算——**多一种引用时这里不必跟着改**。
 *
 * 带 `g` 却可以共用一份：两个消费者（投影这边的 {@link parseMentions}、输入框那边的
 * 粘贴规则）走的都是 `matchAll`，而 `matchAll` 按规范先克隆一份再扫，从不回写这一份的
 * `lastIndex`。此前那行 `TOKEN.lastIndex = 0` 是纯防御，并非真的修过什么。
 *
 * **换成 `exec` 或 `test` 的人得回到这条注释**：那两个会读写 `lastIndex`，共用一份实例
 * 时一处的扫描进度会串到另一处——届时请在那个调用点自己造一份，不要动这里。
 */
export const MENTION_TOKEN = new RegExp(`@(${MENTION_KINDS.join('|')})\\{([^}]*)\\}`, 'g');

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
  for (const match of text.matchAll(MENTION_TOKEN)) {
    const mention = mentionOfToken(match[1], match[2]);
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

/**
 * 一处命中的 `@kind{body}` 还原成引用本身。
 *
 * 两截都收 `string | undefined`，因为调用方拿到的是正则的捕获组——`RegExp` 的类型
 * 不保证组一定在。认不出来就是 `undefined`：**宁可让这一段留在正文里**，也不要造一枚
 * 指向空标识的芯片（那枚芯片屏幕上像模像样，点下去什么都没有）。
 */
export function mentionOfToken(
  kind: string | undefined,
  body: string | undefined,
): Mention | undefined {
  if (kind === undefined || body === undefined || body === '') {
    return undefined;
  }
  if (!(MENTION_KINDS as readonly string[]).includes(kind)) {
    return undefined;
  }
  return mentionFromBody(kind as MentionKind, body);
}

function mentionFromBody(kind: MentionKind, body: string): Mention | undefined {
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
