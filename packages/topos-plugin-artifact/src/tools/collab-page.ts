import { randomUUID } from 'node:crypto';

import type { Tool, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, fieldOf, toolFailure } from '@topos/core/extension';

import {
  collabClient,
  CollabRequestError,
  type createCollabClient,
} from '../node/collab-client.js';

type Client = ReturnType<typeof createCollabClient>;
interface Page {
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly files: Readonly<Record<string, string>>;
}

const READ_SCHEMA: ToolInputSchema = {
  properties: {
    pageId: { type: 'string', description: '协作页面标识。' },
    file: { type: 'string', description: '页面内文件名，缺省 index.html。' },
  },
  required: ['pageId'],
  type: 'object',
};

const EDIT_SCHEMA: ToolInputSchema = {
  properties: {
    pageId: { type: 'string', description: '协作页面标识。' },
    file: { type: 'string', description: '要修改的页面内文件名，缺省 index.html。' },
    baseVersion: { type: 'integer', description: '读取页面时得到的版本。' },
    contents: { type: 'string', description: '该文件的完整新内容。' },
  },
  required: ['pageId', 'baseVersion', 'contents'],
  type: 'object',
};

function pageOf(value: unknown): Page {
  return value as Page;
}

function failure(error: unknown): ToolResult {
  if (error instanceof CollabRequestError && error.status === 403) {
    return toolFailure('write-failed', '当前账号无权修改此页面。');
  }
  return toolFailure('write-failed', error instanceof Error ? error.message : '协作服务请求失败。');
}

function pathOf(pageId: string): string {
  return `/v1/pages/${encodeURIComponent(pageId)}`;
}

async function readPage(client: Client, key: string, pageId: string): Promise<Page> {
  return pageOf(await client.request(key, 'GET', pathOf(pageId)));
}

export function createCollabPageTools(key: string, client: Client = collabClient): readonly Tool[] {
  return [readTool(client, key), editTool(client, key)];
}

function readTool(client: Client, key: string): Tool {
  return {
    name: 'collab_page_read',
    description: '读取受邀协作页面的当前文件与版本；修改前先调用此工具。',
    inputSchema: READ_SCHEMA,
    kind: 'search',
    async execute(input): Promise<ToolResult> {
      const pageId = stringField(input, 'pageId');
      const file = stringField(input, 'file') ?? 'index.html';
      if (pageId === undefined) {
        return toolFailure('invalid-input', '必须指定页面标识。');
      }
      try {
        const page = await readPage(client, key, pageId);
        const contents = page.files[file];
        if (contents === undefined) {
          return toolFailure('resource-not-found', '页面中没有这个文件。');
        }
        if (contents.length > 256_000) {
          return toolFailure('read-failed', '文件超过单次读取上限，请在页面编辑器中处理。');
        }
        return {
          ok: true,
          output: JSON.stringify({
            pageId,
            title: page.title,
            version: page.version,
            file,
            contents,
          }),
        };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

function editTool(client: Client, key: string): Tool {
  return {
    name: 'collab_page_edit',
    description:
      '按读取时的版本新增或修改页面文件。其他文件并发变更会重读重试；目标文件变化则返回冲突。',
    inputSchema: EDIT_SCHEMA,
    kind: 'write',
    async execute(input): Promise<ToolResult> {
      const pageId = stringField(input, 'pageId');
      const file = stringField(input, 'file') ?? 'index.html';
      const contents = stringField(input, 'contents');
      const baseVersion = fieldOf(input, 'baseVersion');
      if (
        pageId === undefined ||
        contents === undefined ||
        typeof baseVersion !== 'number' ||
        !Number.isInteger(baseVersion) ||
        baseVersion < 1
      ) {
        return toolFailure('invalid-input', '必须指定页面标识、版本及完整文件内容。');
      }
      try {
        const baseline = pageOf(
          await client.request(key, 'GET', `${pathOf(pageId)}/versions/${baseVersion}`),
        );
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const current = await readPage(client, key, pageId);
          if (current.files[file] !== baseline.files[file]) {
            return toolFailure(
              'write-failed',
              `版本冲突：${file} 已被其他成员修改。请重读并合并。`,
            );
          }
          try {
            const committed = pageOf(
              await client.request(key, 'POST', `${pathOf(pageId)}/commits`, {
                baseVersion: current.version,
                operationId: randomUUID(),
                changes: { [file]: contents },
              }),
            );
            const verified = await readPage(client, key, pageId);
            if (
              verified.version < committed.version ||
              verified.files[file] !== committed.files[file]
            ) {
              return toolFailure(
                'write-failed',
                '服务端已接收提交，但回读内容与预期不同，请检查页面当前版本。',
              );
            }
            return {
              ok: true,
              output: `已保存页面 ${pageId} 的 ${file}，版本 ${committed.version}。`,
            };
          } catch (error) {
            if (!(error instanceof CollabRequestError) || error.status !== 409) {
              throw error;
            }
          }
        }
        return toolFailure('write-failed', '页面持续发生并发修改，请重读后重试。');
      } catch (error) {
        return failure(error);
      }
    },
  };
}
