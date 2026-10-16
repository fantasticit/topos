/**
 * `render_document`：把工作区里的一份文档按页渲染成 PNG（design §七）。
 *
 * - **读文件走与 `image_describe` 同一道闸**（`guardConfinedReadPath` + `ToolContext.fs`）；
 *   渲染器只收字节，不认识工作区。
 * - **只读类工具**：页图写在数据根的缓存目录，不写工作区，因此不过 `guardWriteMode`——
 *   只读运行下核对版面是合理的。
 * - 格式表不在这里：插件只问平台资源 `supports(name)`。
 */
import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import { guardConfinedReadPath } from '@topos/core/tool-guard';
import type { DocumentRenderAccess, DocumentRenderAccessResult } from '@topos/plugin-node-api';

import { parsePages } from './pages.js';

export const RENDER_DOCUMENT_TOOL_NAME = 'render_document';
/** 单次最多渲染的页数。 */
export const MAX_PAGES_PER_CALL = 20;
const MIN_LONG_EDGE = 256;
const MAX_LONG_EDGE = 2048;

const DESCRIPTION =
  '把工作区中的 PDF 或 Office 文档按页渲染成 PNG 图片，用于核对版面，返回每页图片的路径与尺寸。' +
  `一次最多 ${String(MAX_PAGES_PER_CALL)} 页。改动文档后只重新渲染改过的页。` +
  '渲染结果与原应用中的显示效果可能有差异。';

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: '文档路径（工作区内）。' },
    pages: {
      type: 'string',
      description: `要渲染的页码，如 "1,3-5"；不给即从第 1 页起最多 ${String(MAX_PAGES_PER_CALL)} 页。`,
    },
    longEdge: {
      type: 'integer',
      description: `图片长边像素，${String(MIN_LONG_EDGE)}–${String(MAX_LONG_EDGE)}，缺省 1568。`,
    },
  },
  required: ['path'],
};

type Parsed =
  | { readonly kind: 'ok'; readonly pages?: readonly number[]; readonly longEdge?: number }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

function parseOptions(input: unknown): Parsed {
  const pagesText = stringField(input, 'pages');
  let pages: readonly number[] | undefined;
  if (pagesText !== undefined && pagesText.trim() !== '') {
    const parsed = parsePages(pagesText, MAX_PAGES_PER_CALL);
    if (parsed === undefined) {
      return rejected(`pages 写法无效：${pagesText}。用逗号分隔页码或区间，如 "1,3-5"。`);
    }
    if (parsed === 'too-many') {
      return rejected(`pages 超过单次上限 ${String(MAX_PAGES_PER_CALL)} 页，分几次调用。`);
    }
    pages = parsed;
  }
  const raw = (input as Readonly<Record<string, unknown>> | null)?.longEdge;
  if (
    raw !== undefined &&
    (typeof raw !== 'number' ||
      !Number.isInteger(raw) ||
      raw < MIN_LONG_EDGE ||
      raw > MAX_LONG_EDGE)
  ) {
    return rejected(
      `longEdge 必须是 ${String(MIN_LONG_EDGE)}–${String(MAX_LONG_EDGE)} 之间的整数。`,
    );
  }
  return {
    kind: 'ok',
    ...(pages === undefined ? {} : { pages }),
    ...(typeof raw === 'number' ? { longEdge: raw } : {}),
  };
}

function rejected(message: string): Parsed {
  return { kind: 'rejected', result: toolFailure('invalid-input', message) };
}

/** 结果正文：总页数 + 每页一行 + 截断与缺页的如实说明。 */
export function formatRenderResult(
  result: DocumentRenderAccessResult,
  requested: readonly number[] | undefined,
): string {
  const lines = [`共 ${String(result.totalPages)} 页，已渲染 ${String(result.pages.length)} 页：`];
  for (const page of result.pages) {
    lines.push(
      `第 ${String(page.page)} 页：${page.path}（${String(page.width)}×${String(page.height)}）`,
    );
  }
  if (requested === undefined && result.totalPages > result.pages.length) {
    lines.push(`只渲染了前 ${String(result.pages.length)} 页；其余页用 pages 指定。`);
  }
  const absent = (requested ?? []).filter((page) => page > result.totalPages);
  if (absent.length > 0) {
    lines.push(`第 ${absent.join('、')} 页不存在。`);
  }
  return lines.join('\n');
}

export function createRenderDocumentTool(access: DocumentRenderAccess, signal?: AbortSignal): Tool {
  return {
    name: RENDER_DOCUMENT_TOOL_NAME,
    uiPresentation: { title: '渲染文档', tone: 'cyan', icon: 'image' },
    description: DESCRIPTION,
    inputSchema: SCHEMA,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const guarded = guardConfinedReadPath(context, stringField(input, 'path'));
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }
      if (!access.supports(guarded.path)) {
        return toolFailure('invalid-input', '不支持渲染这种格式的文件；支持 PDF 与 Office 文档。');
      }
      const options = parseOptions(input);
      if (options.kind === 'rejected') {
        return options.result;
      }
      let bytes: Uint8Array;
      try {
        bytes = await context.fs.readBytes(guarded.path);
      } catch (error) {
        return toolFailure(
          'read-failed',
          `无法读取该文件：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      try {
        const result = await access.render({
          name: guarded.path,
          bytes,
          maxPages: MAX_PAGES_PER_CALL,
          ...(options.pages === undefined ? {} : { pages: options.pages }),
          ...(options.longEdge === undefined ? {} : { longEdge: options.longEdge }),
          ...(signal === undefined ? {} : { signal }),
        });
        return { ok: true, output: formatRenderResult(result, options.pages) };
      } catch (error) {
        return toolFailure(
          'command-failed',
          `文档渲染失败：${error instanceof Error ? error.message : String(error)} 原样重试不会得到不同结果。`,
        );
      }
    },
  };
}
