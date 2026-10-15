import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { openWorkspace, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-subagent', '@topos/plugin-work', '@topos/plugin-workflow']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

describe('Workflow 控制面只归插件 owner', () => {
  it.each([
    ['workflow.list', {}],
    ['workflow.read', { name: 'review' }],
    ['workflow.write', { name: 'review', body: '# review' }],
  ] as const)('真实 Workflow 插件活跃时 Host 仍拒绝 legacy RPC %s', async (method, params) => {
    await platformWithHost(
      async (host) => {
        await openWorkspace(host);
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: method,
          method,
          params,
        });
        expect(reply).toMatchObject({
          error: { code: -32601, data: { code: 'UNKNOWN_METHOD' } },
        });
      },
      {
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );
  });
});
