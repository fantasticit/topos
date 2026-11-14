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
const PREVIEW_CHUNK_BYTES = 3 * 1024 * 1024;

/** 这一页只用得上界面桥的这两样：平台能力与本插件 control（硬切 C3c 自 App 迁入隔离界面）。 */
export interface LibrarySurfaceCalls {
  call(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface LibraryService {
  search(kind: string): Promise<LibraryPage>;
  retrieve(
    id: string,
    workspaceId: string | undefined,
    signal?: AbortSignal,
  ): Promise<RetrievedPayload | undefined>;
  retrieveOriginal(
    id: string,
    workspaceId: string | undefined,
    signal?: AbortSignal,
  ): Promise<RetrievedPayload | undefined>;
  explain(id: string, workspaceId: string | undefined): Promise<ArtifactExplanation | undefined>;
  reveal(id: string, workspaceId: string | undefined): Promise<void>;
  remove(id: string, workspaceId: string): Promise<void>;
  /** 把选中的几份存进目标工作区，再把提及插入当前输入框（design §23.19 裁决 3）。 */
  addToTask(
    rows: readonly LibraryRow[],
    targetWorkspaceId: string,
    signal: AbortSignal,
    onPrepared?: (count: number) => void,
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

function chunkMetadataOf(raw: unknown, payload: RetrievedPayload, offset: number) {
  const revision =
    typeof raw === 'object' && raw !== null && 'revision' in raw ? raw.revision : undefined;
  const next =
    typeof raw === 'object' && raw !== null && 'nextOffset' in raw ? raw.nextOffset : null;
  if (revision !== undefined && typeof revision !== 'string') {
    throw new Error('文件预览分块无效，请重试。');
  }
  if (
    next !== null &&
    next !== undefined &&
    (typeof next !== 'number' ||
      !Number.isSafeInteger(next) ||
      next <= offset ||
      payload.bytes.endsWith('='))
  ) {
    throw new Error('文件预览分块无效，请重试。');
  }
  return { revision, next };
}

async function retrievePreview(
  client: LibrarySurfaceCalls,
  id: string,
  workspaceId: string | undefined,
  signal?: AbortSignal,
  original = false,
): Promise<RetrievedPayload | undefined> {
  const chunks: string[] = [];
  let offset = 0;
  let readOriginal = original;
  let first: RetrievedPayload | undefined;
  let firstRevision: string | undefined;
  for (;;) {
    if (signal?.aborted) {
      return undefined;
    }
    const raw = await client.callControl(
      'library.retrieve',
      withWorkspace(
        { id, offset, length: PREVIEW_CHUNK_BYTES, ...(readOriginal ? { original: true } : {}) },
        workspaceId,
      ),
    );
    if (signal?.aborted) {
      return undefined;
    }
    const payload = retrievePayloadOf(raw, previewOriginOf());
    if (payload === undefined) {
      if (first === undefined) {
        return undefined;
      }
      throw new Error('文件预览内容不完整，请重试。');
    }
    const { revision, next } = chunkMetadataOf(raw, payload, offset);
    if (
      first !== undefined &&
      (payload.mediaType !== first.mediaType ||
        payload.name !== first.name ||
        revision !== firstRevision)
    ) {
      throw new Error('文件在读取时发生变化，请重新预览。');
    }
    if (first === undefined) {
      firstRevision = revision;
    }
    first ??= payload;
    chunks.push(payload.bytes);
    // 首块预览失败后，本次读取的其余分块直接取原件；下次打开仍能重新尝试转换。
    readOriginal ||= payload.previewFailed === true;
    if (next === null || next === undefined) {
      return {
        ...first,
        bytes: chunks.join(''),
        ...(payload.htmlPreviewUrl === undefined ? {} : { htmlPreviewUrl: payload.htmlPreviewUrl }),
      };
    }
    offset = next;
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
    retrieve: (id, workspaceId, signal) => retrievePreview(client, id, workspaceId, signal),
    retrieveOriginal: (id, workspaceId, signal) =>
      retrievePreview(client, id, workspaceId, signal, true),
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
    async addToTask(rows, targetWorkspaceId, signal, onPrepared) {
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
        onPrepared?.(mentions.length);
      }
      signal.throwIfAborted();
      if (mentions.length > 0) {
        await client.call('composer.insertText', { text: `${mentions.join(' ')} ` });
      }
    },
  };
}
