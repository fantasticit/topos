import { expect, it } from 'vitest';
import type { KernelPluginRegistry } from '@topos/core';
import { GENUI_BUILTIN_PLUGIN } from '@/builtin-plugin.js';

it('同一份定义拥有工具运行贡献、控制接口与能力开关', async () => {
  const registrations: Record<string, unknown[]> = {};
  const registry = new Proxy(
    {},
    { get: (_, key: string) => (value: unknown) => (registrations[key] ??= []).push(value) },
  ) as KernelPluginRegistry;
  await GENUI_BUILTIN_PLUGIN.activate(registry);
  expect(registrations.addCapability).toMatchObject([{ id: 'genui', requires: [] }]);
  expect(registrations.addControlMethod).toMatchObject([{ name: 'submit' }, { name: 'panels' }]);
  const contribution = registrations.addRuntimeContext?.[0] as {
    contribute(
      context: unknown,
    ): Promise<{ toolExtensions: ((context: unknown) => { name: string }[])[] }>;
  };
  const patch = await contribution.contribute({ services: { hostKind: 'desktop' } });
  expect(patch.toolExtensions.flatMap((one) => one({})).map((one) => one.name)).toEqual([
    'genui_render',
  ]);
});
