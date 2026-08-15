/**
 * `Write`：整文件写入（design D5）。
 *
 * **新建不要求先读，覆盖要求先读。** 判据不是「谨慎」，是有没有既有内容会被丢掉：
 * 新建时没有任何东西可覆盖，强行要求先读一个不存在的文件只是让模型多跑一趟；
 * 覆盖时被丢掉的是它没看过的内容，那正是盲写。
 */
import { guardWorkspacePath, messageOf } from './guard.js';
import {
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

const SCHEMA: ToolInputSchema = {
  properties: {
    contents: { description: '文件的完整新内容。', type: 'string' },
    path: { description: '工作区内的文件路径，可相对可绝对。', type: 'string' },
  },
  required: ['path', 'contents'],
  type: 'object',
};

export function createWriteTool(): Tool {
  return {
    description: '把完整内容写入工作区内的某个文件；覆盖既有文件前必须先读过它。',
    inputSchema: SCHEMA,
    name: 'Write',
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const guarded = guardWorkspacePath(context, fieldOf(input, 'path'));
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      const contents = stringField(input, 'contents');
      if (contents === undefined) {
        return toolFailure('invalid-input', 'contents 必须是字符串（整文件内容）。');
      }

      try {
        if ((await context.fs.exists(guarded.path)) && !context.ledger.hasRead(guarded.path)) {
          return toolFailure(
            'file-not-read',
            `${guarded.path} 已存在但本次运行中尚未读取过，写入会丢掉你没看过的内容。` +
              '请先用 Read 读取它，再决定要写什么。',
          );
        }
        await context.fs.writeFile(guarded.path, contents);
      } catch (error) {
        return toolFailure('write-failed', `写入失败：${messageOf(error)}`);
      }

      // 刚写完的人当然知道文件现在是什么，登记它，后续覆盖不必再读一遍。
      context.ledger.markRead(guarded.path);
      return { ok: true, output: `已写入 ${guarded.path}（${contents.length} 字符）。` };
    },
  };
}
