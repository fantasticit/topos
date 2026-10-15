import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  canonicalDocIdentity,
  comparableDocIdentity,
  runFileDocExclusive,
} from './doc-exclusive.js';

/**
 * 流的序号分配、追加与索引刷新共用跨实例/跨进程临界区。
 * 复用已验证的文件租约；锁身份保留在配置根目录内的隐藏命名空间，避免要求根目录之外的写权限。
 */
export async function runEventStreamExclusive<T>(
  root: string,
  stream: string,
  task: () => Promise<T>,
): Promise<T> {
  const canonical = await canonicalDocIdentity(root, path.join(root, stream));
  const digest = createHash('sha256').update(comparableDocIdentity(canonical)).digest('hex');
  const parent = path.dirname(canonical);
  return runFileDocExclusive(parent, path.join(parent, `.topos-event-stream-${digest}`), task);
}

/**
 * 覆盖「写入到发布完成」的外层租约。它与序号分配锁使用不同身份，允许租约内部继续
 * 调用 `appendIfTail`；两把锁若共用身份会发生不可重入死锁。
 */
export async function runEventStreamPublicationExclusive<T>(
  root: string,
  stream: string,
  task: () => Promise<T>,
): Promise<T> {
  const canonical = await canonicalDocIdentity(root, path.join(root, stream));
  const digest = createHash('sha256').update(comparableDocIdentity(canonical)).digest('hex');
  const parent = path.dirname(canonical);
  return runFileDocExclusive(parent, path.join(parent, `.topos-event-publication-${digest}`), task);
}
