import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
import { requiredString } from './json-rpc.js';
import { LocalSnapshots } from './local-snapshots.js';
import { objectOf, onlyKeys } from './local-document.js';
import { pluginInstallationServiceOf } from './plugin-install-rpc.js';
interface CatalogEntry {
  id: string;
  label: string;
  file: string;
  sha256: string;
}
interface Catalog {
  root: string;
  digest: string;
  entries: CatalogEntry[];
}
const stores = new WeakMap<ToposHost, LocalSnapshots<Catalog>>();
function storeOf(host: ToposHost) {
  let store = stores.get(host);
  if (!store) {
    store = new LocalSnapshots();
    stores.set(host, store);
  }
  return store;
}
async function readBounded(file: string, maximum: number, signal?: AbortSignal) {
  const input = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await input.stat();
    if (!before.isFile() || before.size > maximum) {
      throw new HostError('CATALOG_LIMIT', '目录或制品超出允许范围，请缩小内容后重试。');
    }
    const bytes = Buffer.alloc(before.size + 1);
    let length = 0;
    while (length < bytes.length) {
      signal?.throwIfAborted();
      const result = await input.read(
        bytes,
        length,
        Math.min(64 * 1024, bytes.length - length),
        null,
      );
      if (!result.bytesRead) {
        break;
      }
      length += result.bytesRead;
    }
    const after = await input.stat();
    if (
      length !== before.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    ) {
      throw new HostError('CATALOG_CONTENT_CHANGED', '来源已变化，请重新读取目录。');
    }
    return bytes.subarray(0, length);
  } finally {
    await input.close();
  }
}
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function entryOf(raw: unknown): CatalogEntry {
  const entry = objectOf(raw);
  onlyKeys(entry, ['id', 'label', 'file', 'sha256']);
  const id = requiredString(entry, 'id'),
    label = requiredString(entry, 'label'),
    file = requiredString(entry, 'file');
  if (
    id.length > 256 ||
    label.length > 256 ||
    !/^[-a-zA-Z0-9_.]+\.zip$/u.test(file) ||
    file.startsWith('.') ||
    typeof entry.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(entry.sha256)
  ) {
    throw new HostError('CATALOG_INVALID', '本机目录清单无效，请核对版本与文件范围。');
  }
  return { id, label, file, sha256: entry.sha256 };
}
export async function inspectPluginCatalog(
  host: ToposHost,
  directory: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (!path.isAbsolute(directory) || !(await lstat(directory)).isDirectory()) {
    throw new HostError('CATALOG_INVALID', '请选择本机目录，目录不能为链接。');
  }
  const root = await realpath(directory);
  const bytes = await readBounded(path.join(root, 'topos-catalog.json'), 1024 * 1024, signal);
  const doc = objectOf(JSON.parse(bytes.toString('utf8')));
  onlyKeys(doc, ['schemaVersion', 'entries']);
  if (doc.schemaVersion !== 1 || !Array.isArray(doc.entries) || doc.entries.length > 1000) {
    throw new HostError('CATALOG_INVALID', '本机目录版本或条目数不受支持。');
  }
  const entries = doc.entries.map(entryOf);
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
    throw new HostError('CATALOG_INVALID', '目录存在重复身份，请修正来源清单。');
  }
  const catalogId = storeOf(host).put(signal ?? host, { root, digest: hash(bytes), entries });
  return {
    catalogId,
    location: 'local',
    online: 'not-connected',
    entries: entries.map(({ id, label, sha256 }) => ({ id, label, sha256 })),
  };
}
export async function previewCatalogInstallation(
  host: ToposHost,
  catalogId: string,
  entryId: string,
  signal?: AbortSignal,
) {
  const catalog = storeOf(host).get(signal ?? host, catalogId);
  const entry = catalog.entries.find((item) => item.id === entryId);
  if (!entry) {
    throw new HostError('CATALOG_ENTRY_MISSING', '条目已不存在，请重新选择来源。');
  }
  const index = await readBounded(
    path.join(catalog.root, 'topos-catalog.json'),
    1024 * 1024,
    signal,
  );
  if (hash(index) !== catalog.digest) {
    throw new HostError('CATALOG_CONTENT_CHANGED', '目录已变化，请重新预览来源。');
  }
  const file = path.join(catalog.root, entry.file);
  if ((await realpath(file)) !== file) {
    throw new HostError('CATALOG_CONTENT_CHANGED', '制品路径已变化，请重新选择来源。');
  }
  const bytes = await readBounded(file, 64 * 1024 * 1024, signal);
  if (hash(bytes) !== entry.sha256) {
    throw new HostError('CATALOG_CONTENT_CHANGED', '制品摘要已变化，请重新核对来源。');
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'topos-catalog-'));
  try {
    const frozen = path.join(temporary, 'package.zip');
    await writeFile(frozen, bytes, { flag: 'wx', mode: 0o600 });
    return await pluginInstallationServiceOf(host).inspect(host.userId, frozen, signal);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
export const localCatalogMethods = {
  'plugin.catalog.inspect': (
    host: ToposHost,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ) => inspectPluginCatalog(host, requiredString(params, 'directory'), signal),
  'plugin.catalog.preview-install': (
    host: ToposHost,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ) =>
    previewCatalogInstallation(
      host,
      requiredString(params, 'catalogId'),
      requiredString(params, 'entryId'),
      signal,
    ),
};
