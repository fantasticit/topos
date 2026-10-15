import { retrievePayloadOf } from '@topos/ui/shared/file-preview/model/index.js';
import type { RetrievedPayload } from '@topos/ui/shared/file-preview/model/index.js';
import { serializeMention } from '@topos/ui/shared/lib/mention.js';

import { explanationOf, type ArtifactExplanation } from '../model/library-explain.js';
import type { LibraryRow } from '../model/library-row.js';
import { asLibraryPage, type LibraryPage } from './library-parse.js';

/**
 * **「我的文件」那一页要多少件。**
 *
 * 2000 是按这一页自己的性能闸反推的：它一页画 50 行（`LIBRARY_PAGE_SIZE`，实测 3000 行渲染
 * 1500 毫秒），2000 行是 40 页——翻得到头，而载荷约 1.3 MB。**它不是"用户总共能有多少文件"**，
 * 超出的部分由页顶那句交代指路，不是悄悄没了。
 */
export const LIBRARY_PAGE_LIMIT = 2000;

/** 这一页只用得上界面桥的这两样：平台能力与本插件 control（硬切 C3c 自 App 迁入隔离界面）。 */
export interface LibrarySurfaceCalls {
  call(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface LibraryService {
  search(kind: string): Promise<LibraryPage>;
  retrieve(id: string, workspaceId: string | undefined): Promise<RetrievedPayload | undefined>;
  explain(id: string, workspaceId: string | undefined): Promise<ArtifactExplanation | undefined>;
  reveal(id: string, workspaceId: string | undefined): Promise<void>;
  remove(id: string, workspaceId: string): Promise<void>;
  /** 把选中的几份存进目标工作区，再把提及插入当前输入框（design §23.19 裁决 3）。 */
  addToTask(
    rows: readonly LibraryRow[],
    targetWorkspaceId: string,
    signal: AbortSignal,
  ): Promise<void>;
}

function withWorkspace(params: Record<string, unknown>, workspaceId: string | undefined) {
  return workspaceId === undefined || workspaceId === '' ? params : { ...params, workspaceId };
}

/**
 * 预览源：隔离界面与 HTML 预览由宿主同一个本机源提供，取回的预览凭据要拼在它上面。
 * 界面文档是沙箱里的不透明源，`location.origin` 说不出来，按文档地址解。
 */
function previewOriginOf(): string | undefined {
  try {
    return new URL(document.URL).origin;
  } catch {
    return undefined;
  }
}

export function createLibraryService(client: LibrarySurfaceCalls): LibraryService {
  return {
    async search(kind) {
      const raw = await client
        .callControl('library.search-all', {
          limit: LIBRARY_PAGE_LIMIT,
          ...(kind === '' ? {} : { kind }),
        })
        .catch(() => []);
      return asLibraryPage(raw);
    },
    async retrieve(id, workspaceId) {
      return retrievePayloadOf(
        await client.callControl('library.retrieve', withWorkspace({ id }, workspaceId)),
        previewOriginOf(),
      );
    },
    async explain(id, workspaceId) {
      const raw = await client
        .callControl('library.explain', withWorkspace({ id }, workspaceId))
        .catch(() => undefined);
      return explanationOf(id, raw);
    },
    async reveal(id, workspaceId) {
      await client.callControl('library.reveal', withWorkspace({ id }, workspaceId));
    },
    async remove(id, workspaceId) {
      await client.callControl('library.delete', { id, workspaceId, confirmed: true });
    },
    async addToTask(rows, targetWorkspaceId, signal) {
      signal.throwIfAborted();
      const mentions: string[] = [];
      for (const row of rows) {
        if (row.workspaceId === undefined || row.status === 'cleaned') {
          throw new Error(`${row.name} 已不可用，请刷新文件列表后重试。`);
        }
        const saved = await client.callControl('library.attach', {
          id: row.id,
          workspaceId: row.workspaceId,
          targetWorkspaceId,
        });
        signal.throwIfAborted();
        const path =
          typeof saved === 'object' && saved !== null && 'path' in saved ? saved.path : undefined;
        if (typeof path !== 'string' || path === '') {
          throw new Error(`${row.name} 未能添加，请重试。`);
        }
        mentions.push(
          serializeMention({
            kind: 'file',
            id: path,
            label: row.name.split('/').at(-1) ?? row.name,
          }),
        );
      }
      if (mentions.length > 0) {
        await client.call('composer.insertText', { text: `${mentions.join(' ')} ` });
      }
    },
  };
}
