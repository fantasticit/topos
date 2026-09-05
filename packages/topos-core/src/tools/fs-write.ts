/**
 * `Write`：整文件写入（design D5）。
 *
 * **新建不要求先读，覆盖要求先读。** 判据不是「谨慎」，是有没有既有内容会被丢掉：
 * 新建时没有任何东西可覆盖，强行要求先读一个不存在的文件只是让模型多跑一趟；
 * 覆盖时被丢掉的是它没看过的内容，那正是盲写。
 *
 * `scope: 'runtime'` 那条路写的是**运行时自己那片目录里被显式开放出来的几个**
 * （主题等）。开放哪些由组合根单点派生，且运行时必需的东西（捆绑的 Node、插件
 * 产物、会话日志、明文密钥）从来没被包含进来——见 `scope/runtime-access.ts`。
 */
import {
  assertRuntimeWriteAccess,
  guardRuntimeWritePath,
  guardWritePath,
  guardWriteMode,
  messageOf,
  type RuntimeWriteAccess,
} from './guard.js';
import { runtimeScopeField, writeScopeSchema, type FsWriteOptions } from './fs-scope.js';
import {
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';
import { fileSecurity } from './security.js';

const SCHEMA: ToolInputSchema = {
  properties: {
    contents: { description: '文件的完整新内容。', type: 'string' },
    path: {
      description: '文件路径，可相对可绝对；相对路径以所选 scope 的根为基准。',
      type: 'string',
    },
    ...writeScopeSchema(),
  },
  required: ['path', 'contents'],
  type: 'object',
};

/** 没配可写根即空表——`guardRuntimeWritePath` 对空表一律拒绝（fail-closed）。 */
const EMPTY: RuntimeWriteAccess = { agentHome: '', roots: [] };

export function createWriteTool(options: FsWriteOptions = {}): Tool {
  const runtime: RuntimeWriteAccess =
    options.runtimeWrite === undefined ? EMPTY : assertRuntimeWriteAccess(options.runtimeWrite);
  return {
    description:
      '把完整内容写入某个文件；覆盖既有文件前必须先读过它。缺省写工作区；' +
      'scope=runtime 则写运行时开放出来的那几个目录（如主题），运行时必需的文件改不得。',
    inputSchema: SCHEMA,
    name: 'Write',
    security: fileSecurity('write', 'write', (requested, context) =>
      guardRuntimeWritePath(runtime, requested, context.resolver),
    ),
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      // **模式闸排在所有路径判定之前**：只读是这次运行的属性，与路径无关，
      // 先答它，模型才不会以为换个路径或换个 scope 就成（见 `guardWriteMode`）。
      const forbidden = guardWriteMode(context.policy, 'Write', context.callApproval);
      if (forbidden !== undefined) {
        return forbidden;
      }
      const scope = runtimeScopeField(input);
      if (scope === null) {
        return toolFailure('invalid-input', 'scope 只能是 workspace / runtime 之一。');
      }
      const guarded =
        scope === 'runtime'
          ? guardRuntimeWritePath(runtime, fieldOf(input, 'path'), context.resolver)
          : guardWritePath(context, fieldOf(input, 'path'));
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
