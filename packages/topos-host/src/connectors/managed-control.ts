import { createHash } from 'node:crypto';
import { join } from 'node:path';

const writes = new WeakMap<object, Promise<unknown>>();

/** 配置更新与凭据清理是一次操作，防止重新连接抢在旧凭据删除之前。 */
export function managedControl<T>(owner: object, action: () => Promise<T>): Promise<T> {
  const next = (writes.get(owner) ?? Promise.resolve()).catch(() => undefined).then(action);
  writes.set(owner, next);
  void next
    .finally(() => {
      if (writes.get(owner) === next) {
        writes.delete(owner);
      }
    })
    .catch(() => undefined);
  return next;
}

export function canvaCredentialPath(root: string, id: string): string {
  return oauthCredentialPath(root, 'canva', id);
}

export function oauthCredentialPath(
  root: string,
  provider: 'canva' | 'notion',
  id: string,
): string {
  return join(root, provider, createHash('sha256').update(id).digest('hex'));
}
