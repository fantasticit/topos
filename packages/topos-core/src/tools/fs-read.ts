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

      let contents: string;
      try {
        contents = await context.fs.readFile(guarded.path);
      } catch (error) {
        return toolFailure('read-failed', `读取失败：${messageOf(error)}`);
      }

      // 即便只读了一个片段也登记：约束要挡的是「凭记忆改写」，不是「没读全」。
      // 真正把错误面积收窄到一个片段的是精确匹配，不是这本册子。
      context.ledger.markRead(guarded.path);
      // 全文原样返回，截断交给 `tools.post-execute` 上的溢出策略。
      return { ok: true, output: slice(contents, offset.value, limit.value) };
    },
  };
}
