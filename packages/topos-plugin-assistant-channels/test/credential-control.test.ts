import { expect, it } from 'vitest';
import { credentialControl } from '@/credential-control.js';
import { createConnectorStore } from '@/store.js';

function fixture() {
  const files = new Map<string, string>();
  const docs = {
    read: async (key: string) => files.get(key) ?? null,
    write: async (key: string, value: string) => {
      files.set(key, value);
    },
  };
  const context = {
    home: '',
    userId: 'u1',
    runtime: { docs },
    peerCaller: { id: '@topos/plugin-fixture-one', version: '1.0.0', generation: 1 },
  };
  return {
    docs,
    context,
    call: (method: string, params: Record<string, unknown>) =>
      credentialControl.handle(context as never, method, params),
  };
}

it('经owner读取旧位置凭据，写入与清除仍由owner存储处理', async () => {
  const { docs, call } = fixture();
  await createConnectorStore(docs, 'u1').writeSecret('fixture-one-mail', { token: 'saved-token' });
  expect(await call('connector.credentials.read', { slot: 'mail' })).toEqual({
    credential: { token: 'saved-token' },
  });
  await call('connector.credentials.write', { slot: 'mail', credential: { token: 'replacement' } });
  expect(await createConnectorStore(docs, 'u1').readSecret('fixture-one-mail')).toEqual({
    token: 'replacement',
  });
  await call('connector.credentials.write', { slot: 'mail', credential: null });
  expect(await call('connector.credentials.read', { slot: 'mail' })).toEqual({ credential: null });
});

it('凭据限定在可信调用方与当前用户，参数不能冒充身份', async () => {
  const { context, call } = fixture();
  await call('connector.credentials.write', { slot: 'mail', credential: { token: 'owned' } });
  const other = {
    ...context,
    peerCaller: { ...context.peerCaller, id: '@topos/plugin-fixture-two' },
  };
  expect(
    await credentialControl.handle(other as never, 'connector.credentials.read', {
      slot: 'mail',
      peerCaller: context.peerCaller,
    }),
  ).toEqual({ credential: null });
  expect(
    await credentialControl.handle(
      { ...context, userId: 'u2' } as never,
      'connector.credentials.read',
      { slot: 'mail', userId: 'u1' },
    ),
  ).toEqual({ credential: null });
  await expect(
    credentialControl.handle(
      { ...context, peerCaller: undefined } as never,
      'connector.credentials.read',
      { slot: 'mail', peerCaller: context.peerCaller },
    ),
  ).rejects.toThrow();
  await expect(call('connector.credentials.read', { slot: 'one-mail' })).rejects.toThrow();
  await expect(
    call('connector.credentials.write', { slot: 'mail', credential: { token: 123 } }),
  ).rejects.toThrow();
});

it('不同包作用域不会共享官方插件的旧凭据位置', async () => {
  const { context, call } = fixture();
  await call('connector.credentials.write', { slot: 'mail', credential: { token: 'owned' } });
  expect(
    await credentialControl.handle(
      {
        ...context,
        peerCaller: { ...context.peerCaller, id: '@other/plugin-fixture-one' },
      } as never,
      'connector.credentials.read',
      { slot: 'mail' },
    ),
  ).toEqual({ credential: null });
});

it('共享队列内取消的写入不提交', async () => {
  const files = new Map<string, string>();
  let release!: () => void;
  const blocker = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let first = true;
  const docs = {
    read: async (key: string) => {
      if (first) {
        first = false;
        entered();
        await blocker;
      }
      return files.get(key) ?? null;
    },
    write: async (key: string, value: string) => {
      files.set(key, value);
    },
  };
  const store = createConnectorStore(docs, 'u1');
  const initial = store.writeSecret('fixture-one-initial', { token: 'initial' });
  await started;
  const abort = new AbortController();
  const context = {
    home: '',
    runtime: { docs },
    userId: 'u1',
    peerCaller: { id: '@topos/plugin-fixture-one', version: '1.0.0', generation: 1 },
    signal: abort.signal,
  };
  const pending = credentialControl.handle(context as never, 'connector.credentials.write', {
    slot: 'mail',
    credential: { token: 'cancelled' },
  });
  const rejected = expect(pending).rejects.toThrow();
  abort.abort();
  release();
  await initial;
  await rejected;
  expect(await store.readSecret('fixture-one-mail')).toBeUndefined();
});
