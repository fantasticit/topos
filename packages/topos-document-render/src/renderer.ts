/**
 * 文档渲染器：探测 + 受限转换 + 光栅化 + 缓存，对外只暴露**格式无关**的四个方法。
 *
 * 插件每个代、每个进程上下文具体化**一个**实例（design「平台侧重做」一节）：运行装配、
 * 就绪自报与配置页问的是同一个实例，状态缓存与转换队列因此只有一份。`toPdf` / `peekPdf`
 * 留给将来的「插件贡献预览提供方」原语（今天没有消费者）。
 *
 * ## 状态：短 TTL + 过期先给旧值（stale-while-revalidate）
 *
 * 探测结果是主机事实，进程级缓存 30 秒：用户装完 LibreOffice 后下一条消息就能用上，
 * 不必重启后台服务。**过期时 `status()` 立即返回上一次的结果、后台再刷新**，只有从未
 * 探测过（或 `refresh()` 之后）才等待——运行装配与「插件」页都在热路径上问状态，
 * 不能让它们等一次起进程。版本探针也不排进转换队列（见 `converter.ts`），一份正在跑的
 * 转换不会把状态探测拖住。
 */
import path from 'node:path';

import {
  DEFAULT_MAX_CACHE_BYTES,
  JOBS_DIRNAME,
  META_FILENAME,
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
  /** 用户配置文件的确切位置，进「路径无效 / 无法读取」那两句话里；缺省为占位说法。 */
  readonly configFile?: string | undefined;
  /** 转换环境改变时让旧 PDF 缓存失效。 */
  readonly cacheRevision?: string | undefined;
  /** 可变转换环境（例如已安装字体）的摘要；每次查缓存都重新读取。 */
  readonly cacheEnvironmentSignature?: (() => Promise<string>) | undefined;
  /** 给定可执行文件造转换器；同一路径只造一次，串行队列因此是进程级的。 */
  readonly createConverter: (executable: string, workRoot: string) => SofficeConverter;
  readonly rasterizer: PdfRasterizer;
  readonly now?: (() => number) | undefined;
  readonly statusTtlMs?: number | undefined;
  /**
   * 探测所依赖的可变输入（例如用户配置的可执行文件路径）的摘要；每次取状态都重新读取，
   * 与上一次不同就丢掉缓存的结论、重新探测，不等 TTL。
   */
  readonly statusInputKey?: (() => Promise<string>) | undefined;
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
  /**
   * 只看缓存、不转换：已经转过的答 PDF，否则答 `undefined`。给不能等转换的调用方用
   * （发布时的预览：先返回、后台转，下一次打开时命中这里）。
   */
  peekPdf(input: ToPdfInput): Promise<Uint8Array | undefined>;
  render(request: RenderRequest): Promise<RenderResult>;
}

type ConverterOf = (executable: string) => SofficeConverter;

async function probeStatus(
  locate: () => Promise<LocateResult>,
  converterOf: ConverterOf,
  configFile: string,
  cacheRevision: string | undefined,
): Promise<DocumentRenderStatus> {
  const located = await locate();
  const settled = statusOfLocate(located, configFile);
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
  return {
    available: true,
    version: version.text,
    executable: located.executable,
    cacheSignature: sha256Of(
      Buffer.from(
        `${located.executable}\0${output.trim()}${cacheRevision === undefined ? '' : `\0${cacheRevision}`}`,
        'utf8',
      ),
    ),
  };
}

/**
 * 进程级的状态缓存。TTL 内复用；过期后**先给旧值**、后台刷新（同一时刻只刷一次）；
 * 从未有过结果时才等待那一次探测。
 */
function cachedStatus(
  probe: () => Promise<DocumentRenderStatus>,
  now: () => number,
  ttl: number,
): { readonly get: () => Promise<DocumentRenderStatus>; readonly clear: () => void } {
  let settled: { readonly at: number; readonly value: DocumentRenderStatus } | undefined;
  let pending: Promise<DocumentRenderStatus> | undefined;
  let generation = 0;
  const revalidate = (): Promise<DocumentRenderStatus> => {
    if (pending === undefined) {
      const mine = generation;
      pending = probe()
        .then((value) => {
          if (mine === generation) {
            settled = { at: now(), value };
          }
          return value;
        })
        .finally(() => {
          if (mine === generation) {
            pending = undefined;
          }
        });
    }
    return pending;
  };
  return {
    get() {
      if (settled === undefined) {
        return revalidate();
      }
      if (now() - settled.at >= ttl) {
        void revalidate().catch(() => undefined);
      }
      return Promise.resolve(settled.value);
    },
    clear() {
      generation += 1;
      settled = undefined;
      pending = undefined;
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

interface DigestMeta {
  readonly totalPages: number;
  /** 这个摘要目录里页图的总字节数（回收按它算，不递归 stat）。 */
  readonly bytes: number;
}

async function metaOf(
  rasterizer: PdfRasterizer,
  pdf: Uint8Array,
  dir: string,
): Promise<DigestMeta> {
  const metaFile = path.join(dir, META_FILENAME);
  const meta = await readIfExists(metaFile);
  if (meta !== undefined) {
    const parsed = JSON.parse(new TextDecoder().decode(meta)) as Partial<DigestMeta>;
    if (typeof parsed.totalPages === 'number') {
      return {
        totalPages: parsed.totalPages,
        bytes: typeof parsed.bytes === 'number' ? parsed.bytes : 0,
      };
    }
  }
  const fresh = { totalPages: await rasterizer.countPages(pdf), bytes: 0 };
  await writeAtomically(metaFile, JSON.stringify(fresh));
  return fresh;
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
  const meta = await metaOf(options.rasterizer, pdf, digestDir);
  const totalPages = meta.totalPages;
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
    let written = 0;
    for (const one of produced.pages) {
      const file = path.join(pageDir, `page-${String(one.page)}.png`);
      await writeAtomically(file, one.png);
      written += one.png.byteLength;
      pages.set(one.page, { page: one.page, path: file, width: one.width, height: one.height });
    }
    await writeAtomically(
      path.join(digestDir, META_FILENAME),
      JSON.stringify({ totalPages, bytes: meta.bytes + written }),
    );
  }
  await touch(digestDir);
  await pruneCache(
    options.cacheRoot,
    options.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES,
    new Set([digestDir]),
    (options.now ?? Date.now)(),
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
    () =>
      probeStatus(
        options.locate,
        converterOf,
        options.configFile ?? '用户配置文件 config.json',
        options.cacheRevision,
      ),
    options.now ?? Date.now,
    options.statusTtlMs ?? DEFAULT_STATUS_TTL_MS,
  );
  let statusInput: string | undefined;
  async function currentStatus(): Promise<DocumentRenderStatus> {
    if (options.statusInputKey !== undefined) {
      const input = await options.statusInputKey();
      if (statusInput !== undefined && input !== statusInput) {
        status.clear();
      }
      statusInput = input;
    }
    const current = await status.get();
    if (!current.available || options.cacheEnvironmentSignature === undefined) {
      return current;
    }
    const environment = await options.cacheEnvironmentSignature();
    return {
      ...current,
      cacheSignature: sha256Of(
        Buffer.from(`${current.cacheSignature ?? current.version}\0${environment}`, 'utf8'),
      ),
    };
  }

  async function convertWithCache(input: ToPdfInput): Promise<Uint8Array> {
    const current = await currentStatus();
    if (!current.available) {
      throw new DocumentRenderError('unavailable', current.message);
    }
    const file = pdfCacheFileOf(input, current.cacheSignature ?? current.version);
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

  const pdfCacheFileOf = (input: ToPdfInput, version: string): string =>
    path.join(options.cacheRoot, PDF_DIRNAME, `${sha256Of(input.bytes)}@${version}.pdf`);

  async function peekPdf(input: ToPdfInput): Promise<Uint8Array | undefined> {
    if (isPdfBytes(input.bytes)) {
      return input.bytes;
    }
    const current = await currentStatus();
    return current.available
      ? readIfExists(pdfCacheFileOf(input, current.cacheSignature ?? current.version))
      : undefined;
  }

  async function toPdf(input: ToPdfInput): Promise<Uint8Array> {
    return rejectUnconvertible(input, maxInputBytes) === 'pdf'
      ? input.bytes
      : convertWithCache(input);
  }

  return {
    status: currentStatus,
    refresh: status.clear,
    supports: (name) => documentKindOf(name) !== undefined,
    toPdf,
    peekPdf,
    render: async (request) => renderPages(options, await toPdf(request), request),
  };
}
