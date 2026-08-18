/**
 * `Read`：读工作区内的文件（design D5）。
 *
 * 两个决定：
 *
 *  - **返回原文，不加行号前缀。** `Edit` 做的是精确匹配，模型手里拿的必须就是
 *    文件里的字节；给它一份带装饰的副本，它照抄回来的 `oldText` 永远匹配不上。
 *  - **读过即登记**，登记的是解析后的真实路径（见 `ledger.ts`）。
 */
import { guardWorkspacePath, messageOf } from './guard.js';
import {
  fieldOf,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

const SCHEMA: ToolInputSchema = {
  properties: {
    limit: { description: '最多读取的行数，缺省读到文件末尾。', type: 'integer' },
    offset: { description: '起始行号，从 1 起，缺省 1。', type: 'integer' },
    path: { description: '工作区内的文件路径，可相对可绝对。', type: 'string' },
  },
  required: ['path'],
  type: 'object',
};

/** 可选的正整数字段：给了就必须是正整数，「给了个 0」是入参错误而不是缺省。 */
function positiveIntegerField(
  input: unknown,
  name: string,
): { readonly ok: true; readonly value: number | undefined } | { readonly ok: false } {
  const raw = fieldOf(input, name);
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
    return { ok: false };
  }
  return { ok: true, value: raw };
}

function slice(contents: string, offset: number | undefined, limit: number | undefined): string {
  if (offset === undefined && limit === undefined) {
    return contents;
  }
  const lines = contents.split('\n');
  const from = (offset ?? 1) - 1;
  const to = limit === undefined ? lines.length : from + limit;
  const picked = lines.slice(from, to);
  // 切片一律以换行收尾：模型据此看得出「这不是文件末尾」，而不是误以为最后一行没换行。
  return picked.length === 0 ? '' : `${picked.join('\n')}\n`;
}

/**
 * 这份内容看着像不像二进制。
 *
 * **只看开头一截**：判它是不是文本不需要读完，而一个几十兆的压缩包全扫一遍纯属浪费。
 * NUL 是最省事也最准的那一条——合法的 UTF-8 文本里不会有它。
 */
function looksBinary(bytes: Uint8Array): boolean {
  const span = Math.min(bytes.byteLength, 8_192);
  for (let index = 0; index < span; index += 1) {
    if (bytes[index] === 0) {
      return true;
    }
  }
  return false;
}

export function createReadTool(): Tool {
  return {
    description: '读取工作区内某个文件的内容，可按行偏移与行数截取。',
    inputSchema: SCHEMA,
    name: 'Read',
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const guarded = guardWorkspacePath(context, fieldOf(input, 'path'));
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      const offset = positiveIntegerField(input, 'offset');
      const limit = positiveIntegerField(input, 'limit');
      if (!offset.ok || !limit.ok) {
        return toolFailure('invalid-input', 'offset 与 limit 必须是正整数（行号从 1 起）。');
      }

      let bytes: Uint8Array;
      try {
        bytes = await context.fs.readBytes(guarded.path);
      } catch (error) {
        return toolFailure('read-failed', `读取失败：${messageOf(error)}`);
      }
      /*
       * **二进制要响亮地失败**，不许吐一堆替换字符。
       *
       * 用户上传进来的多半是截图、PDF、压缩包，而按 UTF-8 解码之后它们是几千个
       * `\ufffd`。模型看不出那是什么，只会当成"文件内容"接着往下推——**没有任何
       * 一处报错**。这类失败最贵：它不是报错，是给了一个假答案。
       *
       * 判据是 NUL 字节，与 `Grep` 那边同一条启发（`search-fs.ts` 的「含 NUL 的
       * 文件不出现在命中里」）。两处用同一条规矩，用户才不会遇到"搜得到却读不了"。
       */
      if (looksBinary(bytes)) {
        return toolFailure(
          'read-failed',
          `${guarded.path} 是二进制文件（${String(bytes.byteLength)} 字节），按文本读不了。` +
            '若要基于它产出，用命令行工具处理它，或让用户说明它是什么。',
        );
      }
      const contents = new TextDecoder().decode(bytes);

      // 即便只读了一个片段也登记：约束要挡的是「凭记忆改写」，不是「没读全」。
      // 真正把错误面积收窄到一个片段的是精确匹配，不是这本册子。
      context.ledger.markRead(guarded.path);
      // 全文原样返回，截断交给 `tools.post-execute` 上的溢出策略。
      return { ok: true, output: slice(contents, offset.value, limit.value) };
    },
  };
}
