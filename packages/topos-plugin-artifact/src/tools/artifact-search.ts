/**
 * `artifact_search`：让模型看得见资料库（design D6）。
 *
 * **只返回元数据，一个字节的内容都不返回。** 这不是性能优化——检索命中的很可能是
 * 几 MB 的交付物，把内容一并回给模型，一次调用就能把上下文灌爆，此后它连
 * 「该取哪一个」的判断余地都没有了。要用内容就 `artifact_read` 取回工作区，
 * 此后按普通文件处理。
 *
 * 跨工作区检索由资料库自己拒绝（本工具压根没有表达「别的工作区」的参数）。
 */
import type { ArtifactLibrary } from '../library/library.js';
import type { ArtifactEntry } from '../library/records.js';
import { isArtifactKind } from '../artifact/types.js';

import { messageOf } from '@topos/core/tool-guard';
import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

export const ARTIFACT_SEARCH_TOOL_NAME = 'artifact_search';

/** 缺省条数。给多了等于把「只返回元数据」的好处又还回去一半。 */
const DEFAULT_LIMIT = 20;

const SCHEMA: ToolInputSchema = {
  properties: {
    kind: {
      description: '粗分类筛选。',
      enum: ['document', 'image', 'archive', 'data', 'code', 'report', 'other'],
      type: 'string',
    },
    labels: {
      description: '标签筛选，**全部命中**才算匹配。',
      items: { type: 'string' },
      type: 'array',
    },
    limit: { description: `最多返回几条，缺省 ${DEFAULT_LIMIT}。`, type: 'integer' },
    query: { description: '在名称、描述与标签里做子串匹配。', type: 'string' },
  },
  type: 'object',
};

function numberField(input: unknown, name: string): number | undefined {
  const value = fieldOf(input, name);
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function labelsOf(input: unknown): readonly string[] | undefined {
  const raw = fieldOf(input, 'labels');
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const labels = raw.filter((item): item is string => typeof item === 'string');
  return labels.length === 0 ? undefined : labels;
}

/** 一行一条，字段用两个空格分隔：模型读得懂，也不必为一次检索背一套格式。 */
function lineOf(entry: ArtifactEntry): string {
  const artifact = entry.artifact;
  const labels = artifact.labels.length === 0 ? '' : `  [${artifact.labels.join(' ')}]`;
  const status = entry.status === 'cleaned' ? '  (已清理，内容不可取回)' : '';
  const superseded = entry.superseded ? '  (已被取代)' : '';
  const pinned = entry.pinned ? '  (已标记保留)' : '';
  return (
    `${artifact.id}  ${artifact.name}  ${artifact.kind}/${artifact.mediaType}  ` +
    `${artifact.bytes}B  ${new Date(artifact.createdAt).toISOString()}  run=${artifact.origin.runId}` +
    `${labels}${status}${superseded}${pinned}` +
    `${artifact.description === undefined ? '' : `  — ${artifact.description}`}`
  );
}

export interface ArtifactSearchToolOptions {
  readonly library: ArtifactLibrary;
}

export function createArtifactSearchTool(options: ArtifactSearchToolOptions): Tool {
  return {
    description:
      '检索本工作区资料库里的产物（含以往会话产出的）。**只返回元数据**：标识、名称、' +
      '类型、大小、时间、标签与来源运行；要拿内容请用 artifact_read 按标识取回工作区。' +
      '缺省只列每条版本链的最新一环。',
    inputSchema: SCHEMA,
    kind: 'search',
    name: ARTIFACT_SEARCH_TOOL_NAME,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      void context;
      const kind = stringField(input, 'kind');
      const query = stringField(input, 'query');
      const labels = labelsOf(input);
      try {
        const found = await options.library.search({
          limit: numberField(input, 'limit') ?? DEFAULT_LIMIT,
          ...(query === undefined ? {} : { text: query }),
          ...(isArtifactKind(kind) ? { kind } : {}),
          ...(labels === undefined ? {} : { labels }),
        });
        if (found.length === 0) {
          // 空结果必须说出口：回一段空白，模型只会以为工具坏了并再试一遍。
          return { ok: true, output: '资料库中没有匹配的产物。' };
        }
        return {
          ok: true,
          output: `资料库中匹配到 ${found.length} 个产物：\n${found.map(lineOf).join('\n')}`,
        };
      } catch (error) {
        return toolFailure('read-failed', `检索失败：${messageOf(error)}`);
      }
    },
  };
}
