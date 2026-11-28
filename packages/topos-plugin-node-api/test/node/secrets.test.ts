import { describe, expect, it } from 'vitest';
import { createPluginSecrets, type NativeSecretBackend } from '@/node/secrets.js';

describe('系统凭证访问按用户与插件隔离', () => {
  it('同名键在不同插件和用户之间不可见，删除只影响调用方', async () => {
    const values = new Map<string, string>();
    const backend: NativeSecretBackend = {
      get: async (key) => values.get(key) ?? null,
      set: async (key, value) => {
        values.set(key, value);
      },
      delete: async (key) => {
        values.delete(key);
      },
    };
    const a = createPluginSecrets('u1', 'a', backend);
    const b = createPluginSecrets('u1', 'b', backend);
    const c = createPluginSecrets('u2', 'a', backend);
    await a.set('token', 'private');
    expect(await b.get('token')).toBeNull();
    expect(await c.get('token')).toBeNull();
    await b.delete('token');
    expect(await a.get('token')).toBe('private');
    await a.delete('token');
    expect(await a.get('token')).toBeNull();
  });
});

it('原生后端失败返回稳定不可用错误，中止后不再读取凭证', async () => {
  let reads = 0;
  const backend: NativeSecretBackend = {
    get: async () => {
      reads += 1;
      throw new Error('native unavailable');
    },
    set: async () => undefined,
    delete: async () => undefined,
  };
  const controller = new AbortController();
  const port = createPluginSecrets('u1', 'a', backend, controller.signal);
  await expect(port.get('token')).rejects.toMatchObject({ code: 'SECRETS_UNAVAILABLE' });
  controller.abort();
  await expect(port.get('token')).rejects.toThrow();
  expect(reads).toBe(1);
});
