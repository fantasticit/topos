import type { FilePreview, PreviewInput, PreviewProvider } from '@topos/core';
const DEFAULT_MAX_INPUT_BYTES = 100 * 1024 * 1024;
const DEFAULT_MAX_OUTPUT_BYTES = 200 * 1024 * 1024;
const PPTX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const OFFICE_MEDIA_TYPES = new Set([
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export interface OfficeConvertInput {
  readonly name: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

export interface LibreOfficePreviewOptions {
  readonly convert?: ((input: OfficeConvertInput) => Promise<Uint8Array>) | undefined;
  readonly maxInputBytes?: number | undefined;
  readonly maxOutputBytes?: number | undefined;
}

/**
 * 宿主允许接入的 Office 预览配置。产线上转换器来自组合根具体化的文档渲染器
 * （`host-process.ts`：跟随「文档渲染」插件的启用状态、不阻塞发布）；用例与嵌入宿主可显式给。
 * 两者都没有时组合根不注册 Office 提供方，不会启动任何本机进程。
 */
export interface ConfiguredOfficePreviewOptions extends LibreOfficePreviewOptions {
  readonly convert: (input: OfficeConvertInput) => Promise<Uint8Array>;
}

/** PDF 本身就是浏览器可展示资源，不读取、不复制。 */
export function createPdfPreviewProvider(): PreviewProvider {
  return {
    name: 'pdf-direct@1',
    supports: (mediaType) => mediaType === 'application/pdf',
    generate: async (input) => ({
      resource: { locator: input.locator, mediaType: 'application/pdf' },
    }),
  };
}

/** PPTX 由 webview 内的只读阅读器消费；宿主只复用原件，不读取也不复制。 */
export function createPptxPreviewProvider(): PreviewProvider {
  return {
    name: 'pptx-direct@1',
    supports: (mediaType, name) =>
      mediaType === PPTX_MEDIA_TYPE ||
      ((mediaType === '' || mediaType === 'application/octet-stream') &&
        extensionOf(name) === '.pptx'),
    generate: async (input) => ({
      resource: { locator: input.locator, mediaType: PPTX_MEDIA_TYPE },
    }),
  };
}

/** 宿主组合根只装配“内置直通提供方”，具体格式仍由本适配器拥有。 */
export function createBuiltInDirectPreviewProviders(): readonly PreviewProvider[] {
  return [createPdfPreviewProvider(), createPptxPreviewProvider()];
}

/** Office 格式统一派生成 PDF；转换进程的边界由宿主实现注入。 */
export function createLibreOfficePreviewProvider(
  options: LibreOfficePreviewOptions = {},
): PreviewProvider {
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const convert = options.convert;
  const cache = new Map<string, Promise<FilePreview>>();

  async function generate(input: PreviewInput): Promise<FilePreview> {
    if (convert === undefined) {
      throw new Error('此 Office 文件暂时无法在此预览。请将它下载到本地，用相应的应用打开。');
    }
    const key = `libreoffice-pdf@1:${input.digest}`;
    const existing = cache.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const pending = generateOfficePreview(input, {
      convert,
      maxInputBytes,
      maxOutputBytes,
    });
    cache.set(key, pending);
    try {
      return await pending;
    } catch (error) {
      cache.delete(key);
      throw error;
    }
  }
  return {
    name: 'libreoffice-pdf@1',
    supports: (mediaType, name) =>
      OFFICE_MEDIA_TYPES.has(mediaType) ||
      (mediaType === 'application/octet-stream' && isOfficeFilename(name)),
    generate,
  };
}

function isOfficeFilename(name: string | undefined): boolean {
  const extension = extensionOf(name);
  return (
    extension !== undefined &&
    ['.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx'].includes(extension)
  );
}

function extensionOf(name: string | undefined): string | undefined {
  return name
    ?.replaceAll('\\', '/')
    .split('/')
    .pop()
    ?.toLowerCase()
    .match(/\.[^.]+$/u)?.[0];
}

async function generateOfficePreview(
  input: PreviewInput,
  options: {
    readonly convert: (input: OfficeConvertInput) => Promise<Uint8Array>;
    readonly maxInputBytes: number;
    readonly maxOutputBytes: number;
  },
): Promise<FilePreview> {
  if (input.bytes > options.maxInputBytes) {
    throw new Error(`Office 文件超过预览上限（${String(options.maxInputBytes)} 字节）。`);
  }
  const source = await input.read();
  if (source.byteLength > options.maxInputBytes) {
    throw new Error(`Office 文件超过预览上限（${String(options.maxInputBytes)} 字节）。`);
  }
  const pdf = await options.convert({
    name: input.name,
    mediaType: input.mediaType,
    bytes: source,
  });
  if (pdf.byteLength > options.maxOutputBytes) {
    throw new Error(`转换结果超过预览上限（${String(options.maxOutputBytes)} 字节）。`);
  }
  const locator = await input.write(pdf);
  return { resource: { locator, mediaType: 'application/pdf' } };
}
