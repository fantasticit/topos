import { expect, it, vi } from 'vitest';
import { createKernelPluginRegistry } from '@/composition/kernel-plugins.js';
import { attachRunInterceptors } from '@/composition/interceptors.js';
import { pluginPromptFlag } from '@/composition/kernel-plugin-contrib.js';
import type { AgentConfig } from '@/composition/agent.js';
import type { RunContext } from '@/composition/run.js';

it.each([false, true, undefined])(
  'owner 能力标志为 %s 时拦截器遵守显式禁用，缺省保留兼容',
  (enabled) => {
    const registrar = createKernelPluginRegistry();
    const attach = vi.fn(() => undefined);
    registrar
      .forPlugin('@topos/fixture')
      .addRunInterceptor({ id: 'fixture.guard', order: 100, attach });
    try {
      const flags = enabled === undefined ? {} : { [pluginPromptFlag('@topos/fixture')]: enabled };
      const off = attachRunInterceptors({
        run: {} as RunContext,
        config: { promptContext: { flags } } as AgentConfig,
        cache: undefined,
      });
      expect(attach).toHaveBeenCalledTimes(enabled === false ? 0 : 1);
      off();
    } finally {
      registrar.dispose();
    }
  },
);
