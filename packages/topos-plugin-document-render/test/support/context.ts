/**
 * 工具用例的支架：**真临时工作区 + 真路径解析器 + 真 `WorkspaceFs`**（与 `image_describe`
 * 的用例同一个理由：边界判定是「先 realpath 再词法规范化」，假解析器证明不了越界被拦）。
 * 唯一的替身是渲染器（`@topos/document-render` 的 `DocumentRenderer`）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { SandboxExecutionPolicy, ToolContext } from '@topos/core';
import { createNodePathResolver } from '@core/node/path-resolver';
import { createNodeWorkspaceFs } from '@core/node/workspace-fs';
import type { DocumentRenderer, DocumentRenderStatus, RenderRequest } from '@topos/document-render';

export interface Workspace {
  readonly root: string;
  readonly context: ToolContext;
  put(relative: string, bytes: Uint8Array): string;
  cleanup(): void;
}

export function makeWorkspace(mode: SandboxExecutionPolicy['mode'] = 'workspace-write'): Workspace {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-render-tool-')));
  const context = {
    policy: { mode, workspaceRoot: root },
    resolver: createNodePathResolver(),
    fs: createNodeWorkspaceFs(),
    blobs: {},
    ledger: { markRead: (): void => undefined },
  } as unknown as ToolContext;
  return {
    root,
    context,
    put(relative, bytes) {
      const at = path.join(root, relative);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, bytes);
      return at;
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

export interface FakeRenderer extends DocumentRenderer {
  readonly calls: RenderRequest[];
  /** `refresh()` 被调了几次。 */
  readonly refreshes: number;
}

const AVAILABLE: DocumentRenderStatus = {
  available: true,
  version: '26.8.1.2',
  executable: '/opt/lo/program/soffice',
};

/** 假渲染器：认 `.pdf` / `.docx`，按请求页码回假路径；`totalPages` 与状态由用例定。 */
export function fakeRenderer(
  options: {
    readonly status?: DocumentRenderStatus;
    readonly totalPages?: number;
    readonly fail?: string;
  } = {},
): FakeRenderer {
  const calls: RenderRequest[] = [];
  const totalPages = options.totalPages ?? 3;
  const renderer = {
    calls,
    refreshes: 0,
    status: async () => options.status ?? AVAILABLE,
    refresh: () => {
      renderer.refreshes += 1;
    },
    supports: (name: string) => /\.(pdf|docx)$/u.test(name),
    toPdf: async () => new Uint8Array(),
    peekPdf: async () => undefined,
    render: async (request: RenderRequest) => {
      calls.push(request);
      if (options.fail !== undefined) {
        throw new Error(options.fail);
      }
      const wanted =
        request.pages ??
        Array.from({ length: Math.min(totalPages, request.maxPages) }, (_, i) => i + 1);
      const pages = wanted
        .filter((page) => page <= totalPages)
        .map((page) => ({
          page,
          path: `/cache/page-${String(page)}.png`,
          width: 1568,
          height: 882,
        }));
      return { totalPages, pages };
    },
  };
  return renderer;
}
