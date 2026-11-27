import { expect, it, vi } from 'vitest';
import { createOwnedModelCalls } from '@/model-call-access.js';
import type { PluginResolvedModelBinding } from '@/model-binding-access.js';

it('只将本贡献声明的绑定交给适配器，取消和绑定缺失时不调用', async () => {
  const binding = { apiKey: 'secret' } as PluginResolvedModelBinding;
  const resolve = vi.fn(async () => binding);
  const calls = createOwnedModelCalls(['owned'], resolve);
  const adapter = vi.fn(
    async (value: PluginResolvedModelBinding, input: string) => value.apiKey + input,
  );
  await expect(calls.invoke('foreign', adapter, 'input')).rejects.toThrow('MODEL_SLOT_NOT_OWNED');
  expect(resolve).not.toHaveBeenCalled();
  await expect(calls.invoke('owned', adapter, 'input')).resolves.toBe('secretinput');
  const abort = new AbortController();
  abort.abort();
  await expect(calls.invoke('owned', adapter, 'input', abort.signal)).rejects.toThrow();
  expect(adapter).toHaveBeenCalledTimes(1);
  resolve.mockResolvedValueOnce(undefined as unknown as PluginResolvedModelBinding);
  await expect(calls.invoke('owned', adapter, 'input')).rejects.toThrow(
    'MODEL_BINDING_UNAVAILABLE',
  );
});

it('绑定读取期间取消时，不执行适配器', async () => {
  const abort = new AbortController();
  const calls = createOwnedModelCalls(['owned'], async () => {
    abort.abort();
    return {} as PluginResolvedModelBinding;
  });
  const adapter = vi.fn();
  await expect(calls.invoke('owned', adapter, {}, abort.signal)).rejects.toThrow();
  expect(adapter).not.toHaveBeenCalled();
});
