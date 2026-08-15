/**
 * `artifact_publish`：把工作区里的一个文件显式声明成交付物（design D6）。
 *
 * 与约定输出目录的收录是**两条互补的路**，不是二选一：目录零摩擦但只能从文件推断
 * 元数据；本工具要一次调用，换来的是名称、描述、标签与取代关系都说得清楚。
 *
 * 发布本身**不需要审批**——产出交付物是任务的正常部分。需要审批的是把产物写到
 * 工作区之外，那是跨越边界（design D11）。
 */
import type { ArtifactLibrary } from '../library/library.js';
import { isArtifactError } from '../artifact/types.js';
import { publishFromWorkspace } from '../artifact/publish.js';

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

export const ARTIFACT_PUBLISH_TOOL_NAME = 'artifact_publish';

const SCHEMA: ToolInputSchema = {
  properties: {
    description: { description: '这份交付物是什么，供人在资料库里辨认。', type: 'string' },
    labels: {
      description: '标签，供后续检索收窄范围。',
      items: { type: 'string' },
      type: 'array',
    },
    name: { description: '产物名称，缺省取路径的最后一段。', type: 'string' },
    path: { description: '工作区内的文件路径，可相对可绝对。', type: 'string' },
    supersedes: {
      description: '本产物取代了哪一个既有产物的标识（版本链只认显式声明）。',
      type: 'string',
    },
  },
  required: ['path'],
  type: 'object',
};

function labelsOf(input: unknown): readonly string[] | undefined {
  const raw = fieldOf(input, 'labels');
  if (!Array.isArray(raw)) {
    return undefined;
  }
  return raw.filter((item): item is string => typeof item === 'string');
}

export interface ArtifactPublishToolOptions {
  readonly library: ArtifactLibrary;
  /** 本次运行的溯源。**由装配点注入**：工具不认识会话，也不该认识。 */
  readonly origin: { readonly sessionId: string; readonly runId: string };
  readonly workItemId?: string | undefined;
}

export function createArtifactPublishTool(options: ArtifactPublishToolOptions): Tool {
  return {
    description:
      '把工作区内的一个文件发布成交付物（产物），存进工作区资料库。产物是快照：发布之后' +
      '原文件再改再删都不影响它，后续会话也能检索并取回。写进约定输出目录 out/ 的文件会在' +
      '轮次结束时自动收录，无需调用本工具；需要说明「这是什么」或声明取代关系时才用它。',
    inputSchema: SCHEMA,
    name: ARTIFACT_PUBLISH_TOOL_NAME,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const guarded = guardWorkspacePath(context, fieldOf(input, 'path'));
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      const name = stringField(input, 'name');
      const description = stringField(input, 'description');
      const supersedes = stringField(input, 'supersedes');
      const labels = labelsOf(input);

      try {
        const artifact = await publishFromWorkspace({
          library: options.library,
          fs: context.fs,
          path: guarded.path,
          origin: {
            sessionId: options.origin.sessionId,
            runId: options.origin.runId,
            tool: ARTIFACT_PUBLISH_TOOL_NAME,
            via: 'publish',
            ...(options.workItemId === undefined ? {} : { workItemId: options.workItemId }),
          },
          ...(name === undefined ? {} : { name }),
          ...(description === undefined ? {} : { description }),
          ...(supersedes === undefined ? {} : { supersedes }),
          ...(labels === undefined ? {} : { labels }),
        });
        return {
          ok: true,
          output:
            `已发布产物 ${artifact.id}：${artifact.name}（${artifact.bytes} 字节，${artifact.kind}）。` +
            `${artifact.supersedes === undefined ? '' : `它取代了 ${artifact.supersedes}。`}` +
            '内容已快照，后续对原文件的修改不再影响它。',
        };
      } catch (error) {
        // 产物层的错误（取代目标不存在、名称非法）是模型改得对的一类，如实回给它。
        const code = isArtifactError(error) ? 'invalid-input' : 'read-failed';
        return toolFailure(code, `发布失败：${messageOf(error)}`);
      }
    },
  };
}
