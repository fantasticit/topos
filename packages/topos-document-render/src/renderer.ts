/**
 * 文档渲染器：探测 + 受限转换 + 光栅化 + 缓存，对外只暴露**格式无关**的四个方法。
 *
 * 两个组合根各具体化**一个**实例（design §四 方案 A）：桌面端同一实例既喂 Office 预览的
 * `convert`，又作为平台资源交给插件——两个消费者因此共用一次转换、一份缓存。
 *
 * ## 状态带短 TTL
 *
 * 探测结果是主机事实，进程级缓存 30 秒：用户装完 LibreOffice 后下一条消息就能用上，
 * 不必重启后台服务；运行装配只读缓存，不在热路径上反复起进程。
 */
import path from 'node:path';

import {
  DEFAULT_MAX_CACHE_BYTES,
  JOBS_DIRNAME,
  PDF_DIRNAME,
  pngSizeOf,
  pruneCache,
  readIfExists,
  sha256Of,
  touch,
  writeAtomically,
} from './cache.js';
import type { SofficeConverter } from './converter.js';
import { DocumentRenderError } from './errors.js';
import { documentKindOf, isPdfBytes } from './formats.js';
import type { LocateResult } from './locate.js';
import { selectPages, type PdfRasterizer } from './rasterize.js';
import {
  cannotRunStatus,
  statusOfLocate,
  unsupportedVersionStatus,
  type DocumentRenderStatus,
} from './status.js';
import { meetsMinimumVersion, parseSofficeVersion } from './version.js';

export const DEFAULT_LONG_EDGE = 1568;
export const MAX_LONG_EDGE = 2048;
export const DEFAULT_STATUS_TTL_MS = 30_000;
const DEFAULT_MAX_INPUT_BYTES = 100 * 1024 * 1024;

export interface DocumentRendererOptions {
  /** `<home>/cache/document-render`。 */
  readonly cacheRoot: string;
  /** 每次刷新状态时调一次（含读用户配置）。 */
  readonly locate: () => Promise<LocateResult>;
  /** 给定可执行文件造转换器；同一路径只造一次，串行队列因此是进程级的。 */
  readonly createConverter: (executable: string, workRoot: string) => SofficeConverter;
  readonly rasterizer: PdfRasterizer;
  readonly now?: (() => number) | undefined;
  readonly statusTtlMs?: number | undefined;
  readonly maxInputBytes?: number | undefined;
  readonly maxCacheBytes?: number | undefined;
}

export interface ToPdfInput {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly signal?: AbortSignal | undefined;
}

export interface RenderRequest extends ToPdfInput {
  /** 从 1 起的页码；缺省为前 `maxPages` 页。 */
  readonly pages?: readonly number[] | undefined;
  readonly maxPages: number;
  readonly longEdge?: number | undefined;
}

export interface RenderedPage {
  readonly page: number;
  readonly path: string;
  readonly width: number;
  readonly height: number;
}

export interface RenderResult {
  readonly totalPages: number;
  readonly pages: readonly RenderedPage[];
}

export interface DocumentRenderer {
  status(): Promise<DocumentRenderStatus>;
  /** 丢掉状态缓存，下一次 `status()` 重新探测。 */
  refresh(): void;
  supports(name: string): boolean;
  toPdf(input: ToPdfInput): Promise<Uint8Array>;
  render(request: RenderRequest): Promise<RenderResult>;
}

type ConverterOf = (executable: string) => SofficeConverter;

async function probeStatus(
  locate: () => Promise<LocateResult>,
  converterOf: ConverterOf,
): Promise<DocumentRenderStatus> {
  const located = await locate();
  const settled = statusOfLocate(located);
  if (settled !== undefined || located.kind !== 'found') {
    return settled ?? cannotRunStatus('探测结果不完整');
  }
  let output: string;
  try {
    output = await converterOf(located.executable).version();
  } catch (error) {
    return cannotRunStatus(error instanceof Error ? error.message : String(error));
  }
  const version = parseSofficeVersion(output);
  if (version === undefined) {
    return cannotRunStatus('无法识别版本号');
  }
  if (!meetsMinimumVersion(version)) {
    return unsupportedVersionStatus(version);
  }
  return { available: true, version: version.text, executable: located.executable };
}

/** 进程级的状态缓存：TTL 内复用同一个探测 Promise。 */
function cachedStatus(
  probe: () => Promise<DocumentRenderStatus>,
  now: () => number,
  ttl: number,
): { readonly get: () => Promise<DocumentRenderStatus>; readonly clear: () => void } {
  let cached: { readonly at: number; readonly value: Promise<DocumentRenderStatus> } | undefined;
  return {
    get() {
      if (cached === undefined || now() - cached.at >= ttl) {
        cached = { at: now(), value: probe() };
      }
      return cached.value;
    },
    clear() {
      cached = undefined;
    },
  };
}

function rejectUnconvertible(input: ToPdfInput, maxInputBytes: number): 'pdf' | 'office' {
  if (input.bytes.byteLength > maxInputBytes) {
    throw new DocumentRenderError(
      'too-large',
      `文件超过渲染上限（${String(Math.round(maxInputBytes / 1024 / 1024))} MiB）。`,
    );
  }
  if (isPdfBytes(input.bytes)) {
    return 'pdf';
  }
  const kind = documentKindOf(input.name);
  if (kind === undefined) {
    throw new DocumentRenderError('unsupported-format', '不支持渲染这种格式的文件。');
  }
  if (kind === 'pdf') {
    throw new DocumentRenderError('invalid-pdf', '文件扩展名是 .pdf，但内容不是 PDF。');
  }
  return kind;
}

async function totalPagesOf(
  rasterizer: PdfRasterizer,
  pdf: Uint8Array,
  dir: string,
): Promise<number> {
  const metaFile = path.join(dir, 'meta.json');
  const meta = await readIfExists(metaFile);
  if (meta !== undefined) {
    const parsed = JSON.parse(new TextDecoder().decode(meta)) as { totalPages?: unknown };
    if (typeof parsed.totalPages === 'number') {
      return parsed.totalPages;
    }
  }
  const totalPages = await rasterizer.countPages(pdf);
  await writeAtomically(metaFile, JSON.stringify({ totalPages }));
  return totalPages;
}

function clampLongEdge(value: number | undefined): number {
  return Math.min(Math.max(Math.round(value ?? DEFAULT_LONG_EDGE), 64), MAX_LONG_EDGE);
}

async function renderPages(
  options: DocumentRendererOptions,
  pdf: Uint8Array,
  request: RenderRequest,
): Promise<RenderResult> {
  const longEdge = clampLongEdge(request.longEdge);
  const digestDir = path.join(options.cacheRoot, sha256Of(pdf));
  const pageDir = path.join(digestDir, String(longEdge));
  const totalPages = await totalPagesOf(options.rasterizer, pdf, digestDir);
  const wanted = selectPages(totalPages, request);
  const pages = new Map<number, RenderedPage>();
  for (const page of wanted) {
    const file = path.join(pageDir, `page-${String(page)}.png`);
    const size = pngSizeOf((await readIfExists(file)) ?? new Uint8Array());
    if (size !== undefined) {
      pages.set(page, { page, path: file, ...size });
    }
  }
  const missing = wanted.filter((page) => !pages.has(page));
  if (missing.length > 0) {
    const produced = await options.rasterizer.rasterize(pdf, {
      pages: missing,
      maxPages: request.maxPages,
      longEdge,
    });
    for (const one of produced.pages) {
      const file = path.join(pageDir, `page-${String(one.page)}.png`);
      await writeAtomically(file, one.png);
      pages.set(one.page, { page: one.page, path: file, width: one.width, height: one.height });
    }
  }
  await touch(digestDir);
  await pruneCache(
    options.cacheRoot,
    options.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES,
    new Set([digestDir]),
  );
  return { totalPages, pages: wanted.flatMap((page) => pages.get(page) ?? []) };
}

export function createDocumentRenderer(options: DocumentRendererOptions): DocumentRenderer {
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  const workRoot = path.join(options.cacheRoot, JOBS_DIRNAME);
  const converters = new Map<string, SofficeConverter>();
  const inflight = new Map<string, Promise<Uint8Array>>();
  const converterOf: ConverterOf = (executable) => {
    const existing = converters.get(executable) ?? options.createConverter(executable, workRoot);
    converters.set(executable, existing);
    return existing;
  };
  const status = cachedStatus(
    () => probeStatus(options.locate, converterOf),
    options.now ?? Date.now,
    options.statusTtlMs ?? DEFAULT_STATUS_TTL_MS,
  );

  async function convertWithCache(input: ToPdfInput): Promise<Uint8Array> {
    const current = await status.get();
    if (!current.available) {
      throw new DocumentRenderError('unavailable', current.message);
    }
    const file = path.join(
      options.cacheRoot,
      PDF_DIRNAME,
      `${sha256Of(input.bytes)}@${current.version}.pdf`,
    );
    const hit = await readIfExists(file);
    if (hit !== undefined) {
      await touch(file);
      return hit;
    }
    const pending =
      inflight.get(file) ??
      (async () => {
        const pdf = await converterOf(current.executable).toPdf(input);
        await writeAtomically(file, pdf);
        return pdf;
      })().finally(() => inflight.delete(file));
    inflight.set(file, pending);
    return pending;
  }

  async function toPdf(input: ToPdfInput): Promise<Uint8Array> {
    return rejectUnconvertible(input, maxInputBytes) === 'pdf'
      ? input.bytes
      : convertWithCache(input);
  }

  return {
    status: status.get,
    refresh: status.clear,
    supports: (name) => documentKindOf(name) !== undefined,
    toPdf,
    render: async (request) => renderPages(options, await toPdf(request), request),
  };
}
