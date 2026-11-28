import { createHash } from 'node:crypto';
import { PluginPortError, type PluginSecretAccess } from '../network.js';

export interface NativeSecretBackend {
  get(account: string): Promise<string | null>;
  set(account: string, value: string): Promise<void>;
  delete(account: string): Promise<void>;
}
/** 原生后端只在首次访问时加载；无钥匙串的平台绝不退回明文文件。 */
export function createPluginSecrets(
  userId: string,
  pluginId: string,
  backend?: NativeSecretBackend,
  signal?: AbortSignal,
): PluginSecretAccess {
  const account = (key: string) => {
    signal?.throwIfAborted();
    if (
      !pluginId ||
      !userId ||
      !key ||
      key.length > 256 ||
      [...key].some((char) => char.charCodeAt(0) < 32)
    ) {
      throw new PluginPortError('SECRET_KEY_INVALID', '凭证名称无效。请重新输入。');
    }
    return createHash('sha256')
      .update(JSON.stringify([userId, pluginId, key]))
      .digest('hex');
  };
  const native = async () => {
    try {
      return backend ?? (await nativeSecrets());
    } catch {
      throw new PluginPortError(
        'SECRETS_UNAVAILABLE',
        '系统凭证存储当前不可用。请解锁系统钥匙串后重试，或使用无需凭证的来源。',
      );
    }
  };
  const invoke = async <T>(
    key: string,
    action: (native: NativeSecretBackend, account: string) => Promise<T>,
  ): Promise<T> => {
    const owned = account(key);
    try {
      const result = await action(await native(), owned);
      signal?.throwIfAborted();
      return result;
    } catch (error) {
      if (signal?.aborted) {
        throw signal.reason;
      }
      if (error instanceof PluginPortError) {
        throw error;
      }
      throw new PluginPortError(
        'SECRETS_UNAVAILABLE',
        '系统凭证存储当前不可用。请解锁系统钥匙串后重试，或使用无需凭证的来源。',
      );
    }
  };
  return Object.freeze({
    async get(key: string) {
      return invoke(key, (backend, account) => backend.get(account));
    },
    async set(key: string, value: string) {
      if (Buffer.byteLength(value) > 4096) {
        throw new PluginPortError('SECRET_LIMIT', '凭证超过大小限制。请检查后重试。');
      }
      await invoke(key, (backend, account) => backend.set(account, value));
    },
    async delete(key: string) {
      await invoke(key, (backend, account) => backend.delete(account));
    },
  });
}
let loading: Promise<NativeSecretBackend> | undefined;
function nativeSecrets(): Promise<NativeSecretBackend> {
  loading ??= import('./system-secrets.js').then(({ systemSecrets }) => systemSecrets());
  return loading;
}
