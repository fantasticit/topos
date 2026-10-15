/**
 * `artifact_read`：把既有产物取回当前工作区（design D6）。
 *
 * 取回之后它就是**一个普通文件**：可读可改，而对它的修改**不影响原产物**——
 * 快照不可变，这正是「用上次那份东西继续」能成立的原因。
 *
 * 目标路径照样过工作区边界判定：取回是往工作区里写，写到边界之外就是导出，
 * 那要走审批（design D11），不是本工具的事。
 */
import type { ArtifactLibrary } from '../library/library.js';
import { explainLookup } from '../library/tombstone.js';
import { isArtifactError } from '../artifact/types.js';

import { guardWritePath, messageOf } from '@topos/core/tool-guard';
import type { Tool, ToolContext, ToolErrorCode, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';

export const ARTIFACT_READ_TOOL_NAME = 'artifact_read';

const SCHEMA: ToolInputSchema = {
  properties: {
    id: { description: '产物标识（由 artifact_search 给出）。', type: 'string' },
    path: {
      description: '取回到工作区内的哪个路径，缺省用产物自己的名称。',
      type: 'string',
    },
  },
  required: ['id'],
  type: 'object',
};

/**
 * 产物层的错误码 → 工具失败码。**两者分开**：一个是资料库的说法，一个是给模型的说法。
 *
 * 正常路径上「已清理 / 不存在」在取内容之前就被拦下了；这里接的是**取的过程中**
 * 才暴露出来的那些（对象在两次调用之间被清掉、后端读失败），照样要分得清。
 */
function codeOf(error: unknown): ToolErrorCode {
  if (!isArtifactError(error)) {
    return 'read-failed';
  }
  if (error.code === 'ARTIFACT_CLEANED') {
    return 'resource-removed';
  }
  return error.code === 'ARTIFACT_NOT_FOUND' ? 'resource-not-found' : 'invalid-input';
}

export interface ArtifactReadToolOptions {
  readonly library: ArtifactLibrary;
}

export function createArtifactReadTool(options: ArtifactReadToolOptions): Tool {
  return {
    description:
      '按标识把资料库里的产物取回当前工作区。取回后它就是一个普通文件，读它改它都不会' +
      '影响资料库里那份快照。产物已过期清理时会明确说出来——那与「标识不存在」是两码事。',
    inputSchema: SCHEMA,
    kind: 'write',
    name: ARTIFACT_READ_TOOL_NAME,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const id = stringField(input, 'id');
      if (id === undefined || id.trim() === '') {
        return toolFailure('invalid-input', 'id 必须是非空字符串（产物标识）。');
      }

      let content: Uint8Array;
      let name: string;
      try {
        const lookup = await options.library.get(id);
        if (lookup.kind !== 'available') {
          // 先查再取：这样「已清理」与「不存在」各自有自己的说法，
          // 而不是被一句笼统的「读取失败」抹平。
          return toolFailure(
            lookup.kind === 'cleaned' ? 'resource-removed' : 'resource-not-found',
            explainLookup(lookup),
          );
        }
        name = lookup.entry.artifact.name;
        content = await options.library.fetch(id);
      } catch (error) {
        return toolFailure(codeOf(error), `取回失败：${messageOf(error)}`);
      }

      const guarded = guardWritePath(context, stringField(input, 'path') ?? name);
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      try {
        await context.fs.writeBytes(guarded.path, content);
      } catch (error) {
        return toolFailure('write-failed', `写入工作区失败：${messageOf(error)}`);
      }
      // 取回来的文件当然是"已经知道内容"的，登记它，后续覆盖不必再读一遍。
      context.ledger.markRead(guarded.path);
      return {
        ok: true,
        output: `已把产物 ${id}（${name}）取回到 ${guarded.path}（${content.byteLength} 字节）。此后它是一个普通文件，改它不影响资料库中的那份快照。`,
      };
    },
  };
}
