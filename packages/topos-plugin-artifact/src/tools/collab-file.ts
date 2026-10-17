import type { Tool, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

import { collabClient, type createCollabClient } from '../node/collab-client.js';

type Client = ReturnType<typeof createCollabClient>;

const SEARCH_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', description: '按文件名搜索；不填时列出指定文件夹。' },
    parentId: { type: 'string', description: '文件夹标识；不填时列出根目录。' },
    page: { type: 'integer', description: '页码，每页最多返回 50 条；缺省第 1 页。' },
  },
  required: [],
};

const READ_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '从检索结果得到的文件标识。' },
  },
  required: ['id'],
};

const WRITE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: '文件名。' },
    mediaType: { type: 'string', description: '文件 MIME 类型，如 text/markdown。' },
    contents: { type: 'string', description: 'UTF-8 文件全文；单次上限 8 MB。' },
    parentId: { type: 'string', description: '目标文件夹标识；不填时写入根目录。' },
    onConflict: {
      type: 'string',
      description: '同名时 error、replace（追加版本）或 keepBoth；缺省 error。',
    },
  },
  required: ['name', 'mediaType', 'contents'],
};

function failure(error: unknown, kind: 'read-failed' | 'write-failed' = 'read-failed'): ToolResult {
  return toolFailure(kind, error instanceof Error ? error.message : '资料服务请求失败。');
}

function searchTool(client: Client, key: string): Tool {
  return {
    name: 'collab_file_search',
    description: '检索当前账号的云端资料，返回文件标识、名称和版本。',
    inputSchema: SEARCH_SCHEMA,
    kind: 'search',
    async execute(input): Promise<ToolResult> {
      const query = new URLSearchParams({ pageSize: '50' });
      const search = stringField(input, 'query');
      const parentId = stringField(input, 'parentId');
      const page = fieldOf(input, 'page');
      if (page !== undefined && (typeof page !== 'number' || !Number.isInteger(page) || page < 1)) {
        return toolFailure('invalid-input', '页码必须是正整数。');
      }
      if (search !== undefined) {
        query.set('query', search);
      }
      if (parentId !== undefined) {
        query.set('parentId', parentId);
      }
      if (page !== undefined) {
        query.set('page', String(page));
      }
      try {
        const result = await client.request(key, 'GET', `/v1/files?${query.toString()}`);
        return { ok: true, output: JSON.stringify(result) };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

export function createCollabFileTools(key: string, client: Client = collabClient): readonly Tool[] {
  return [
    searchTool(client, key),
    {
      name: 'collab_file_read',
      description: '读取当前账号云端资料中的文字文件。二进制文件请通过资料库界面下载。',
      inputSchema: READ_SCHEMA,
      kind: 'search',
      async execute(input): Promise<ToolResult> {
        const id = stringField(input, 'id');
        if (id === undefined) {
          return toolFailure('invalid-input', '必须指定文件标识。');
        }
        try {
          const content = (await client.request(
            key,
            'GET',
            `/v1/files/${encodeURIComponent(id)}/content`,
          )) as { name: string; mediaType: string; version: number; data: string };
          if (
            !content.mediaType.startsWith('text/') &&
            !/(?:json|xml|javascript)/u.test(content.mediaType)
          ) {
            return toolFailure('read-failed', '此格式无法作为文字读取，请在资料库中下载。');
          }
          const bytes = Buffer.from(content.data, 'base64');
          if (bytes.length > 256_000) {
            return toolFailure('read-failed', '文件超过单次读取上限，请在资料库中下载。');
          }
          return {
            ok: true,
            output: JSON.stringify({
              id,
              name: content.name,
              version: content.version,
              contents: bytes.toString('utf8'),
            }),
          };
        } catch (error) {
          return failure(error);
        }
      },
    },
    {
      name: 'collab_file_write',
      description: '将 UTF-8 内容写入云端资料。同名替换会追加版本，不删除历史。',
      inputSchema: WRITE_SCHEMA,
      kind: 'write',
      async execute(input): Promise<ToolResult> {
        const name = stringField(input, 'name');
        const mediaType = stringField(input, 'mediaType');
        const contents = stringField(input, 'contents');
        const onConflict = stringField(input, 'onConflict') ?? 'error';
        if (name === undefined || mediaType === undefined || contents === undefined) {
          return toolFailure('invalid-input', '必须指定文件名、类型及完整内容。');
        }
        if (!['error', 'replace', 'keepBoth'].includes(onConflict)) {
          return toolFailure('invalid-input', '同名处理方式无效。');
        }
        const data = Buffer.from(contents, 'utf8');
        if (data.length > 8 * 1024 * 1024) {
          return toolFailure('invalid-input', '文件超过 8 MB，请缩小内容后重试。');
        }
        try {
          const file = (await client.request(key, 'POST', '/v1/files', {
            kind: 'file',
            parentId: stringField(input, 'parentId') ?? null,
            name,
            mediaType,
            data: data.toString('base64'),
            onConflict,
          })) as { id: string; version: number };
          return { ok: true, output: `已保存文件 ${file.id}，版本 ${file.version}。` };
        } catch (error) {
          return failure(error, 'write-failed');
        }
      },
    },
  ];
}
