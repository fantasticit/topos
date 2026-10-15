/**
 * **把真正发出去的那一份请求体拆成人读得懂的几层。**
 *
 * ## 它替掉的东西
 *
 * 「实际发送内容」此前把整份请求体原样贴出来，用户读到的是这样一段：
 *
 * ```
 * …\n\n**3. 缺三条本次引入的架构决策**…","status":"cancelled"}],"omittedMessages":0,"instruction":"同意"}
 * ```
 *
 * 三处毛病叠在一起：转义没有还原（满屏 `\n` 与 `\"`，正文本来是 markdown）、
 * JSON 的骨架漏了出来（`"omittedMessages":0` 是**结构**，不是内容）、没有分层
 * （本轮指令「同意」两个字是这段里最重要的一句，却埋在末尾）。
 *
 * ## 形态
 *
 * 请求体由插件的 `conversationPrompt` 拼出：一行前言，换行，然后一份
 * `{ messages, omittedMessages, instruction }`。**对话为空时它就是那句指令本身**，
 * 没有 JSON——所以解析失败不是异常，是另一条正常路径。
 */

export interface DeliveredMessage {
  readonly role: string;
  readonly author: string;
  readonly text: string;
  readonly status?: string;
  readonly omittedCharacters?: number;
}

export interface DeliveredInput {
  /** 本轮指令。**这是这段里最重要的一句**，因此单独一格。 */
  readonly instruction: string;
  readonly messages: readonly DeliveredMessage[];
  /** 因长度限制被丢掉的较早消息条数。 */
  readonly omittedMessages: number;
  /** 前言：说清这份历史是什么、不是什么。 */
  readonly note: string;
  /** 原始请求体。**不删**——它是排障证据，收进次级折叠段。 */
  readonly raw: string;
  /** 拆开了没有。没拆开时只摆原文，不假装拆开了。 */
  readonly structured: boolean;
}

export function parseDeliveredInput(text: string): DeliveredInput {
  const start = text.indexOf('\n{');
  const parsed = start < 0 ? undefined : safeParse(text.slice(start + 1));
  if (parsed === undefined) {
    return {
      instruction: text,
      messages: [],
      omittedMessages: 0,
      note: '',
      raw: text,
      structured: false,
    };
  }
  return {
    instruction: typeof parsed.instruction === 'string' ? parsed.instruction : '',
    messages: messagesOf(parsed.messages),
    omittedMessages: typeof parsed.omittedMessages === 'number' ? parsed.omittedMessages : 0,
    note: text.slice(0, start).trim(),
    raw: text,
    structured: true,
  };
}

function safeParse(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (
      typeof value !== 'object' ||
      value === null ||
      !Array.isArray((value as { messages?: unknown }).messages)
    ) {
      return undefined;
    }
    return value as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function messagesOf(value: unknown): readonly DeliveredMessage[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((raw) => {
    const row = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    return {
      role: typeof row.role === 'string' ? row.role : 'user',
      author: typeof row.author === 'string' ? row.author : '',
      text: typeof row.text === 'string' ? row.text : '',
      ...(typeof row.status === 'string' ? { status: row.status } : {}),
      ...(typeof row.omittedCharacters === 'number'
        ? { omittedCharacters: row.omittedCharacters }
        : {}),
    };
  });
}

/** 一条消息在折叠态最多摆这么多字。 */
export const MESSAGE_PREVIEW_CHARACTERS = 600;

/**
 * **也按行数收一道。**
 *
 * 字符数一个人扛不住这件事：**一条 500 字符的表格比一条 800 字符的散文高得多**——
 * markdown 表格每行几十个字符却占一整行，一条五行表格轻松顶掉半屏，而它连 600 字符
 * 都不到，按旧阈值一个字都不折。视觉高度是折叠要管的东西，行数是它最便宜的代理。
 */
export const MESSAGE_PREVIEW_LINES = 10;

export interface MessagePreview {
  readonly text: string;
  readonly collapsed: boolean;
  readonly hiddenCharacters: number;
}

/** 两道闸取先到的那一道：字符数与行数谁先触底就在哪儿切。 */
export function messagePreview(text: string): MessagePreview {
  const byLines = lineLimit(text, MESSAGE_PREVIEW_LINES);
  const cut = Math.min(MESSAGE_PREVIEW_CHARACTERS, byLines);
  if (cut >= text.length) {
    return { text, collapsed: false, hiddenCharacters: 0 };
  }
  return { text: text.slice(0, cut), collapsed: true, hiddenCharacters: text.length - cut };
}

function lineLimit(text: string, lines: number): number {
  let index = -1;
  for (let seen = 0; seen < lines; seen += 1) {
    const next = text.indexOf('\n', index + 1);
    if (next < 0) {
      return text.length;
    }
    index = next;
  }
  return index;
}
