/**
 * `render_document`：把工作区里的一份文档按页渲染成 PNG（design §七）。
 *
 * - 文件读取由 `guardConfinedReadPath` 与 `ToolContext.fs` 约束；
 *   渲染器只收字节，不认识工作区。
 * - **只读类工具**：页图写在数据根的缓存目录，不写工作区，因此不过 `guardWriteMode`——
 *   只读运行下核对版面是合理的。
 * - 格式表不在这里：只问渲染器 `supports(name)`。
 */
import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import { guardConfinedReadPath } from '@topos/core/tool-guard';
import type { DocumentRenderer, RenderResult } from '@topos/document-render';

import { parsePages } from './pages.js';

export const RENDER_DOCUMENT_TOOL_NAME = 'render_document';

/** 工具只用渲染器的这两样。 */
export type RenderAccess = Pick<DocumentRenderer, 'supports' | 'render'>;
/** 单次最多渲染的页数。 */
export const MAX_PAGES_PER_CALL = 20;
const MIN_LONG_EDGE = 256;
const MAX_LONG_EDGE = 2048;

const DESCRIPTION =
  '把工作区中的 PDF 或 Office 文档按页渲染成 PNG 图片，返回每页图片的路径与尺寸。' +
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

function viewingStepOf(context: ToolContext): string {
  if (context.imageInput === true && context.availableTools?.some((tool) => tool.name === 'Read')) {
    return '用 Read 查看页图。';
  }
  const reader = context.availableTools?.find((tool) =>
    tool.referencedInputModalities?.includes('image'),
  );
  return reader === undefined
    ? '页图已生成，当前会话无法读取图片内容。'
    : `用 ${reader.name} 查看页图。`;
}

/** 结果正文：总页数 + 每页一行 + 截断与缺页的如实说明 + 下一步。 */
export function formatRenderResult(
  result: RenderResult,
  requested: readonly number[] | undefined,
  viewingStep?: string,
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
  if (result.pages.length > 0 && viewingStep !== undefined) {
    lines.push(viewingStep);
  }
  return lines.join('\n');
}

/**
 * 渲染失败翻成给模型的回执，**按类别给下一步**（渲染器抛的错带 `code`）：
 * - 不可用 / 起不来：不重试，如实告诉用户这次核对不了——**不转述**给用户看的那句
 *   （里面有「无需重启应用」这类只对人说的话）；
 * - 超时：少要几页再试；
 * - 被取消：什么都不用做；
 * - 其余（文件损坏、格式、过大）：原因原样带上，原样重试没有用。
 */
export function renderFailureOf(error: unknown, signal: AbortSignal | undefined): ToolResult {
  const code = (error as { readonly code?: unknown } | null)?.code;
  const reason = error instanceof Error ? error.message : String(error);
  if (signal?.aborted === true) {
    return toolFailure('command-failed', '渲染已取消。');
  }
  if (code === 'unavailable' || code === 'cannot-run') {
    return toolFailure(
      'command-failed',
      '当前环境无法渲染文档。不要重试；告诉用户这次无法核对渲染效果。',
    );
  }
  if (code === 'timeout') {
    return toolFailure('command-failed', '文档渲染超时。用 pages 少要几页后再试。');
  }
  return toolFailure('command-failed', `文档渲染失败：${reason} 原样重试不会得到不同结果。`);
}

export function createRenderDocumentTool(access: RenderAccess, signal?: AbortSignal): Tool {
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
        return {
          ok: true,
          output: formatRenderResult(result, options.pages, viewingStepOf(context)),
        };
      } catch (error) {
        return renderFailureOf(error, signal);
      }
    },
  };
}
