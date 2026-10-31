/**
 * 模型资料库的本机副本：内置快照 + `<home>/cache/model-catalog/` 里下载的更新。
 *
 * **联网能力由组合根装上，缺省不接**（`enableModelKnowledgeUpdates`）。不接的宿主只用内置
 * 快照，这是明确的降级而不是错误；所以测试默认不可能出网，只有真正的桌面入口才会。
 *
 * 读取永远不等网络：后台更新失败时保留现有资料，新资料下次生效。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  MODELS_DEV_URL,
  builtinSnapshot,
  parseSnapshot,
  projectModelsDev,
  type CatalogSnapshot,
} from '@topos/model-catalog';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

const MAX_DOWNLOAD_BYTES = 16 * 1024 * 1024;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

export type KnowledgeFetch = (
  url: string,
  init: { readonly headers: Record<string, string>; readonly signal: AbortSignal },
) => Promise<Response>;

interface KnowledgeMeta {
  readonly etag?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly checkedAt?: number | undefined;
}

interface KnowledgeState {
  readonly snapshot: CatalogSnapshot;
  readonly meta: KnowledgeMeta;
}

export interface KnowledgeStatus {
  readonly version: string;
  readonly updatedAt?: string;
  readonly autoUpdate: boolean;
}

export interface ModelKnowledgeStore {
  snapshot(): Promise<CatalogSnapshot>;
  status(autoUpdate: boolean): Promise<KnowledgeStatus>;
  /** 立即更新。失败抛出，现有资料不受影响。 */
  refresh(): Promise<void>;
  /** 资料过期时在后台更新。不等待、不报错。 */
  refreshInBackground(): void;
  /** 等后台更新收场。只有测试需要知道这件事。 */
  idle(): Promise<void>;
}

async function readBoundedText(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN);
  if (declared > MAX_DOWNLOAD_BYTES || response.body === null) {
    await response.body?.cancel();
    throw new Error('响应体超过大小上限。');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAX_DOWNLOAD_BYTES) {
      await reader.cancel();
      throw new Error('响应体超过大小上限。');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const temporary = `${file}.${String(process.pid)}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, file);
}

async function readCached(dir: string): Promise<KnowledgeState | undefined> {
  try {
    const snapshot = parseSnapshot(
      JSON.parse(await readFile(path.join(dir, 'snapshot.json'), 'utf8')),
    );
    const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8')) as KnowledgeMeta;
    return { snapshot, meta };
  } catch {
    return undefined;
  }
}

async function loadState(dir: string): Promise<KnowledgeState> {
  const cached = await readCached(dir);
  const builtin = builtinSnapshot();
  /* 应用升级后内置快照可能比下载的新；`etag` 属于被弃用的那份，不能带着走。 */
  if (cached === undefined || cached.snapshot.version < builtin.version) {
    return { snapshot: builtin, meta: { checkedAt: cached?.meta.checkedAt } };
  }
  return cached;
}

function createStore(home: string, fetcher: KnowledgeFetch | undefined): ModelKnowledgeStore {
  const dir = path.join(home, 'cache', 'model-catalog');
  let state: Promise<KnowledgeState> | undefined;
  let background: Promise<void> | undefined;
  const current = () => (state ??= loadState(dir));

  const saveMeta = async (snapshot: CatalogSnapshot, meta: KnowledgeMeta) => {
    state = Promise.resolve({ snapshot, meta });
    await mkdir(dir, { recursive: true });
    await writeAtomic(path.join(dir, 'meta.json'), JSON.stringify(meta));
  };

  const download = async (send: KnowledgeFetch) => {
    const { snapshot, meta } = await current();
    const checkedAt = Date.now();
    const response = await send(MODELS_DEV_URL, {
      headers: meta.etag === undefined ? {} : { 'if-none-match': meta.etag },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (response.status === 304) {
      await saveMeta(snapshot, { ...meta, checkedAt });
      return;
    }
    if (!response.ok) {
      throw new Error(`服务返回 ${String(response.status)}。`);
    }
    const updatedAt = new Date(checkedAt).toISOString();
    const next = parseSnapshot(
      projectModelsDev(JSON.parse(await readBoundedText(response)), updatedAt.slice(0, 10)),
    );
    await mkdir(dir, { recursive: true });
    await writeAtomic(path.join(dir, 'snapshot.json'), JSON.stringify(next));
    await saveMeta(next, {
      etag: response.headers.get('etag') ?? undefined,
      updatedAt,
      checkedAt,
    });
  };

  const backgroundRun = async (send: KnowledgeFetch) => {
    const { snapshot, meta } = await current();
    if (meta.checkedAt !== undefined && Date.now() - meta.checkedAt < STALE_AFTER_MS) {
      return;
    }
    try {
      await download(send);
    } catch {
      /* 失败也记一次检查：端点坏着时不必每次读取都再撞一回。 */
      await saveMeta(snapshot, { ...meta, checkedAt: Date.now() }).catch(() => undefined);
    }
  };

  return {
    snapshot: async () => (await current()).snapshot,
    status: async (autoUpdate) => {
      const { snapshot, meta } = await current();
      return {
        version: snapshot.version,
        ...(meta.updatedAt === undefined ? {} : { updatedAt: meta.updatedAt }),
        autoUpdate,
      };
    },
    refresh: async () => {
      if (fetcher === undefined) {
        throw new HostError(
          'MODEL_CATALOG_UPDATE_UNAVAILABLE',
          '无法更新模型资料库：当前运行方式不支持联网更新。现有资料不受影响，请在桌面端重试。',
        );
      }
      try {
        await download(fetcher);
      } catch (error: unknown) {
        throw new HostError(
          'MODEL_CATALOG_UPDATE_FAILED',
          '无法更新模型资料库：下载失败或数据不完整。现有资料不受影响，请检查网络连接后重试。',
          { cause: error },
        );
      }
    },
    refreshInBackground: () => {
      if (fetcher === undefined || background !== undefined) {
        return;
      }
      background = backgroundRun(fetcher)
        .catch(() => undefined)
        .finally(() => {
          background = undefined;
        });
    },
    idle: async () => {
      await background;
    },
  };
}

const fetchers = new WeakMap<ToposHost, KnowledgeFetch>();
const stores = new WeakMap<ToposHost, ModelKnowledgeStore>();

/** 组合根调用：允许这个宿主访问资料库更新地址。 */
export function enableModelKnowledgeUpdates(host: ToposHost, fetcher: KnowledgeFetch): void {
  fetchers.set(host, fetcher);
  stores.delete(host);
}

export function modelKnowledgeOf(host: ToposHost): ModelKnowledgeStore {
  const known = stores.get(host);
  if (known !== undefined) {
    return known;
  }
  const created = createStore(host.process.home, fetchers.get(host));
  stores.set(host, created);
  return created;
}
