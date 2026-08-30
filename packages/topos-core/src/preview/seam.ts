/**
 * 预览接缝：**核心只负责调度与存取，不认识任何具体格式**（design D9）。
 *
 * 全模块只做三件事：按媒体类型挑一个提供方、给它一个按需取内容的口子、
 * 把它产出的东西规范化。任何一处开始认识 PDF 有几页、PNG 有多宽，D9 就作废了。
 *
 * **本文件不 import 任何 `node:` 内置**，也就没有落盘与起进程的能力——
 * 由 `test/preview/dependency-audit.test.ts` 机检。
 */
import type {
  ArtifactPreview,
  PreviewBlobReader,
  PreviewDescriptor,
  PreviewInput,
  PreviewOutcome,
  PreviewProvider,
  PreviewSubject,
} from './types.js';

export interface PreviewSeamOptions {
  /** 按登记顺序选取，**先声明支持的先用**——不去比谁"更合适"，那是猜。 */
  readonly providers?: readonly PreviewProvider[] | undefined;
  /** 取内容用的对象库。不给即提供方拿不到内容，随即降级。 */
  readonly blobs?: PreviewBlobReader | undefined;
}

export interface PreviewSeam {
  /** 已登记的提供方名，供宿主自查这套装配到底接了什么。 */
  readonly providers: readonly string[];
  /** 生成预览。**永不抛异常**：降级形态是可用状态，不是缺陷。 */
  preview(artifact: PreviewSubject): Promise<PreviewOutcome>;
}

/** 降级形态：四项全部来自元数据，一个字节的内容都不用读。 */
function descriptorOf(artifact: PreviewSubject): PreviewDescriptor {
  return {
    kind: artifact.kind,
    mediaType: artifact.mediaType,
    name: artifact.name,
    bytes: artifact.bytes,
  };
}

/**
 * 挑一个提供方。
 *
 * `supports` 抛异常时**跳过它继续往下找**：一个判定函数写坏了，不该把同一套装配里
 * 其余提供方一起废掉。跳过是静默的，但结果里的 `degraded` 会如实落在
 * `provider-failed` 而不是 `no-provider`——两者对运维的含义不同。
 */
function selectProvider(
  providers: readonly PreviewProvider[],
  mediaType: string,
  name: string,
): { provider: PreviewProvider | undefined; failure: string | undefined } {
  let failure: string | undefined;
  for (const provider of providers) {
    try {
      if (provider.supports(mediaType, name)) {
        return { provider, failure: undefined };
      }
    } catch (error) {
      failure = `提供方 ${provider.name} 的 supports 抛出异常：${messageOf(error)}`;
    }
  }
  return { provider: undefined, failure };
}

/**
 * 规范化提供方的产出。
 *
 * 只留协议认识的三项，其余一律丢掉：提供方多塞的字段会一路流到线上，
 * 而线上格式是冻结的。全空即视同没有产出——一份空摘要对界面等同于没有提供方。
 */
function normalize(result: unknown): ArtifactPreview | undefined {
  if (typeof result !== 'object' || result === null) {
    return undefined;
  }
  const raw = result as ArtifactPreview;
  const preview: ArtifactPreview = {
    ...(typeof raw.thumbnail === 'string' && raw.thumbnail !== ''
      ? { thumbnail: raw.thumbnail }
      : {}),
    ...(typeof raw.excerpt === 'string' && raw.excerpt !== '' ? { excerpt: raw.excerpt } : {}),
    ...(typeof raw.pages === 'number' && Number.isFinite(raw.pages) ? { pages: raw.pages } : {}),
    ...(typeof raw.resource?.locator === 'string' &&
    raw.resource.locator !== '' &&
    typeof raw.resource.mediaType === 'string' &&
    raw.resource.mediaType !== ''
      ? { resource: { locator: raw.resource.locator, mediaType: raw.resource.mediaType } }
      : {}),
  };
  return Object.keys(preview).length === 0 ? undefined : preview;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function inputOf(artifact: PreviewSubject, blobs: PreviewBlobReader | undefined): PreviewInput {
  return {
    locator: artifact.locator,
    mediaType: artifact.mediaType,
    bytes: artifact.bytes,
    name: artifact.name,
    digest: artifact.digest,
    async read(): Promise<Uint8Array> {
      if (blobs === undefined) {
        // 拒绝，而不是给一份空内容：后者会让提供方产出一个"看着成功"的空摘要。
        throw new Error('本次装配没有接对象库，预览提供方取不到产物内容。');
      }
      return blobs.get(artifact.locator);
    },
    async write(content: Uint8Array): Promise<string> {
      if (blobs?.put === undefined) {
        throw new Error('本次装配没有接可写对象库，预览提供方无法保存派生内容。');
      }
      return (await blobs.put(content)).locator;
    },
  };
}

export function createPreviewSeam(options: PreviewSeamOptions = {}): PreviewSeam {
  const providers = [...(options.providers ?? [])];

  return Object.freeze({
    providers: providers.map((provider) => provider.name),

    async preview(artifact: PreviewSubject): Promise<PreviewOutcome> {
      const descriptor = descriptorOf(artifact);
      const selected = selectProvider(providers, artifact.mediaType, artifact.name);
      if (selected.provider === undefined) {
        return {
          descriptor,
          degraded: selected.failure === undefined ? 'no-provider' : 'provider-failed',
          ...(selected.failure === undefined ? {} : { failure: selected.failure }),
        };
      }

      const provider = selected.provider;
      let produced: unknown;
      try {
        produced = await provider.generate(inputOf(artifact, options.blobs));
      } catch (error) {
        // 一次预览失败不该把调用方带下水：预览是锦上添花，名称和大小一直都在。
        return {
          descriptor,
          provider: provider.name,
          degraded: 'provider-failed',
          failure: messageOf(error),
        };
      }

      const preview = normalize(produced);
      if (preview === undefined) {
        return { descriptor, provider: provider.name, degraded: 'provider-empty' };
      }
      return { descriptor, provider: provider.name, preview };
    },
  });
}
