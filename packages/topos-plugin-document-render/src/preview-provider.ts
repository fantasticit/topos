/** 文件预览的转换能力由本插件贡献；宿主只调度通用预览契约。 */
import type { PreviewInput, PreviewProvider, ProcessContext } from '@topos/core';
import { nameWithExtension, PDF_MEDIA_TYPE } from '@topos/document-render';
import { previewProviderContribution } from '@topos/plugin-node-api';

import type { RendererSource } from './renderer-source.js';

const MAX_OUTPUT_BYTES = 200 * 1024 * 1024;
const MAX_CACHED_PREVIEWS = 32;
type PreviewResult = Awaited<ReturnType<PreviewProvider['generate']>>;

async function convertedPreview(input: PreviewInput, renderer: ReturnType<RendererSource['of']>) {
  const pdf = await renderer.toPdf({
    name: nameWithExtension(input.name, input.mediaType),
    bytes: await input.read(),
  });
  if (pdf.byteLength > MAX_OUTPUT_BYTES) {
    throw new Error('转换结果超过预览上限。');
  }
  const locator = await input.write(pdf);
  return { resource: { locator, mediaType: PDF_MEDIA_TYPE } };
}

function cacheFor(
  caches: WeakMap<ProcessContext, Map<string, Promise<PreviewResult>>>,
  process: ProcessContext,
) {
  let cache = caches.get(process);
  if (cache === undefined) {
    cache = new Map();
    caches.set(process, cache);
  }
  return cache;
}

function rememberPreview(
  cache: Map<string, Promise<PreviewResult>>,
  key: string,
  build: () => Promise<PreviewResult>,
): Promise<PreviewResult> {
  const pending = build();
  cache.set(key, pending);
  if (cache.size > MAX_CACHED_PREVIEWS) {
    cache.delete(cache.keys().next().value!);
  }
  void pending.catch(() => {
    if (cache.get(key) === pending) {
      cache.delete(key);
    }
  });
  return pending;
}

async function validCachedPreview(
  cache: Map<string, Promise<PreviewResult>>,
  key: string,
  process: ProcessContext,
  existing: Promise<PreviewResult>,
  build: () => Promise<PreviewResult>,
): Promise<PreviewResult> {
  const result = await existing;
  if (
    result.resource !== undefined &&
    (await process.blobs.stat(result.resource.locator)) !== undefined
  ) {
    if (cache.get(key) === existing) {
      cache.delete(key);
      cache.set(key, existing);
    }
    return result;
  }
  // 派生对象可能已被清理；在同一同步步骤中替换缓存，让并发请求共享重建。
  const current = cache.get(key);
  if (current !== existing && current !== undefined) {
    return current;
  }
  return rememberPreview(cache, key, build);
}

export function documentPreviewProviderContribution(renderers: RendererSource) {
  const caches = new WeakMap<ProcessContext, Map<string, Promise<PreviewResult>>>();
  return previewProviderContribution((process): PreviewProvider => {
    const renderer = renderers.of(process);
    const cache = cacheFor(caches, process);
    return {
      name: 'document-render@1',
      supports: (mediaType, name = '') => renderer.supports(nameWithExtension(name, mediaType)),
      async generate(input) {
        const status = await renderer.status();
        if (!status.available) {
          return convertedPreview(input, renderer);
        }
        const key = `${status.cacheSignature ?? `${status.executable}:${status.version}`}\0${input.digest}\0${nameWithExtension(input.name, input.mediaType)}`;
        const existing = cache.get(key);
        if (existing !== undefined) {
          return validCachedPreview(cache, key, process, existing, () =>
            convertedPreview(input, renderer),
          );
        }
        return rememberPreview(cache, key, () => convertedPreview(input, renderer));
      },
    };
  });
}
