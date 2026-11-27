import { expect, it, vi } from 'vitest';
import type { ToposHost } from '@/host.js';
import { controlModelCompletion } from '@/plugin-control-completion.js';
const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock('@topos/plugin-node-api', () => ({
  createAuxiliaryModelBindingAccess: () => ({ completePrompt: () => complete }),
}));
vi.mock('@/model-doc.js', () => ({ readModelDoc: async () => ({}) }));
vi.mock('@/plugin-model-status.js', () => ({ isPluginModelBound: async () => true }));
vi.mock('@/auxiliary-model-transport.js', () => ({ auxiliaryModelTransport: {} }));
function fixture() {
  let drain: (plugin: unknown) => Promise<void> = async () => undefined;
  const plugin = { id: 'fixture.generation', version: '1.0.0', generation: 1 };
  const owner = { plugin, kind: 'control' as const, id: 'fixture.generate', value: {} };
  const host = {
    process: { docs: {} },
    pluginContributions: {
      generationState: () => 'active',
      manifestOf: () => ({ capability: { modelSlots: [{ key: 'fixture-generation' }] } }),
      onDrain: (listener: typeof drain) => {
        drain = listener;
        return () => undefined;
      },
    },
  } as unknown as ToposHost;
  return {
    call: controlModelCompletion(host, owner, new AbortController().signal),
    drain: () => drain(plugin),
  };
}
it('未声明模型槽在读取凭据或调用模型前被拒绝', async () => {
  complete.mockReset();
  const f = fixture();
  await expect(f.call('other-slot', '来源')).rejects.toMatchObject({
    code: 'MODEL_SLOT_NOT_OWNED',
  });
  expect(complete).not.toHaveBeenCalled();
});
it('控制调用返回后发起的生成仍登记在途账本，排空中止并等待', async () => {
  complete.mockReset();
  let start!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  complete.mockImplementation(
    (_prompt: string, signal: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        start();
      }),
  );
  const f = fixture();
  const pending = f.call('fixture-generation', '明确来源');
  const rejected = expect(pending).rejects.toThrow();
  await started;
  await f.drain();
  await rejected;
  expect(complete).toHaveBeenCalledOnce();
});
