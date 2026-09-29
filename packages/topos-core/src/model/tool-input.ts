/**
 * 模型给的工具入参原文 → 值。流式与非流式两条路**共用这一处**，判定标准只有一套。
 *
 * ## 为什么不直接 `JSON.parse`
 *
 * `JSON.parse` 失败时，循环一律回话「多半是太长、撞了输出上限被截断，请改小」。
 * 可失败的原因不止截断一种，另一种更常见于短入参：**模型写出了语法上不合法、但意思
 * 毫无歧义的 JSON**——最典型的是字符串里直接敲了换行或制表符，而 JSON 要求写成
 * `\n` / `\t`。一段三行的问题交给 `ask_user`，入参只有几百字节，却被告知"太长被截断"，
 * 模型于是一遍遍删减内容重发，每次都因为同一个换行失败——看上去像是"参数过多"。
 *
 * 这里分三步：
 *
 *  1. 原样解析，成了就成了；
 *  2. **只修没有歧义的那几种**：字符串里的裸控制字符（换行、回车、制表等）转义成
 *     对应的转义序列；整段入参被网关原样发了两遍（`{…}{…}`）时取一份。两者都只有
 *     一种合理的读法。**有歧义的一律不修**——比如字符串里没转义的双引号，是结束字符串
 *     还是正文的一部分，猜错了就是替模型执行一次它没说过的调用；
 *  3. 仍然失败就如实报告：是**没写完**（截断的形状：字符串或括号没闭合）还是**写错了**
 *     （语法错误，附解析器的原话与位置）。两者的下一步完全相反——前者要改小，后者
 *     删减内容毫无用处，要做的是修正那一处语法。
 */

/** 解析结果。失败时带着"没写完还是写错了"，由循环据此选回话。 */
export type ToolInputParse =
  | {
      readonly ok: true;
      readonly value: unknown;
      /** 经过了哪一种无歧义修复；原样解析成功时缺省。 */
      readonly repaired?: 'control-characters' | 'duplicated';
    }
  | {
      readonly ok: false;
      /** 形状是"没写完"：字符串或括号在原文结尾处仍未闭合。 */
      readonly incomplete: boolean;
      /** 解析器的原话（含位置），给模型看它错在哪。 */
      readonly reason: string;
    };

interface Scan {
  /** 结尾时是否仍在字符串里。 */
  readonly inString: boolean;
  /** 结尾时未闭合的括号层数。 */
  readonly depth: number;
  /** 顶层值在哪个下标闭合（第一个）；从未闭合为 -1。 */
  readonly firstTopLevelEnd: number;
  /** 把字符串里的裸控制字符转义之后的原文。 */
  readonly escaped: string;
}

const CONTROL_ESCAPES: Readonly<Record<string, string>> = {
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\b': '\\b',
  '\f': '\\f',
};

function escapeControl(char: string): string {
  return CONTROL_ESCAPES[char] ?? `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
}

/** 按字符走一遍，记下字符串与括号的状态。**不做任何猜测**，只数。 */
function scan(raw: string): Scan {
  let inString = false;
  let escaping = false;
  let depth = 0;
  let firstTopLevelEnd = -1;
  let escaped = '';
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index] ?? '';
    if (inString) {
      if (escaping) {
        escaping = false;
      } else if (char === '\\') {
        escaping = true;
      } else if (char === '"') {
        inString = false;
      } else if (char < ' ') {
        escaped += escapeControl(char);
        continue;
      }
      escaped += char;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{' || char === '[') {
      depth += 1;
    } else if (char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0 && firstTopLevelEnd < 0) {
        firstTopLevelEnd = index;
      }
    }
    escaped += char;
  }
  return { inString, depth, firstTopLevelEnd, escaped };
}

function tryParse(text: string): { ok: true; value: unknown } | { ok: false; reason: string } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error: unknown) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * 整段入参被原样发了两遍。有的网关在流尾把完整入参再补发一次，拼接起来就是
 * `{…}{…}`。**两半必须逐字相同**才认——只要有一个字节不同，就不知道该信哪一份。
 */
function duplicatedHalf(raw: string, firstTopLevelEnd: number): string | undefined {
  const trimmed = raw.trim();
  if (firstTopLevelEnd < 0 || trimmed.length % 2 !== 0) {
    return undefined;
  }
  const half = trimmed.slice(0, trimmed.length / 2);
  return half === trimmed.slice(trimmed.length / 2) ? half : undefined;
}

export function parseToolInput(raw: string): ToolInputParse {
  const direct = tryParse(raw);
  if (direct.ok) {
    return { ok: true, value: direct.value };
  }
  const shape = scan(raw);
  if (shape.escaped !== raw) {
    const repaired = tryParse(shape.escaped);
    if (repaired.ok) {
      return { ok: true, value: repaired.value, repaired: 'control-characters' };
    }
  }
  const half = duplicatedHalf(shape.escaped, shape.firstTopLevelEnd);
  if (half !== undefined) {
    const repaired = tryParse(half);
    if (repaired.ok) {
      return { ok: true, value: repaired.value, repaired: 'duplicated' };
    }
  }
  return { ok: false, incomplete: shape.inString || shape.depth > 0, reason: direct.reason };
}

/**
 * 端点给的 `arguments` 字段 → 原文。
 *
 * 协议规定它是**字符串**，但有的兼容端点直接给一个对象。此前按"不是字符串就当空"
 * 处理，整份入参被静默丢掉，工具拿到的是空入参，报的是"缺少必填参数"——模型于是
 * 以为自己漏了什么，反复重发一份同样会被丢掉的入参。对象原样序列化回去就好。
 */
export function argumentsText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(value);
  }
  return '';
}
