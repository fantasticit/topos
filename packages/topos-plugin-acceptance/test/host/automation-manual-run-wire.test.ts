import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { resolveSchedulerStatus } from '@topos/plugin-automation/node';
import { automationSessionIdOfRun } from '@topos/plugin-automation/node/dispatch';
import {
  automationSchedulerProbeFor,
  automationStoreFor,
} from '@topos/plugin-automation/node/host-state';
import { stageWorkspaceBundledPluginCatalog } from '@topos/plugin-runtime';
import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { startDaemon } from '@/main.js';

import { OFFICIAL_PLUGIN_CATALOG } from '../fixtures/official-plugin-catalog.js';
import { provisionModel, tempHome } from '@host-test/support.js';

async function schedulerRunning(daemon: Awaited<ReturnType<typeof startDaemon>>): Promise<void> {
  await expect
    .poll(
      async () => (await resolveSchedulerStatus(automationSchedulerProbeFor(daemon.host))).state,
      { timeout: 5_000 },
    )
    .toBe('running');
}

async function automationCatalogRoot(): Promise<string> {
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-wire-catalog-'));
  const distribution = JSON.parse(
    await readFile(path.join(workspaceRoot, 'distribution/topos-plugin-bundles.json'), 'utf8'),
  ) as {
    readonly profiles: {
      readonly desktop: { readonly plugins: readonly Readonly<Record<string, unknown>>[] };
    };
  };
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      desktop: {
        plugins: distribution.profiles.desktop.plugins.filter(
          (plugin) => plugin.package === '@topos/plugin-automation',
        ),
      },
    },
  });
  const catalog = await stageWorkspaceBundledPluginCatalog(workspaceRoot, policy, 'desktop', root);
  await writeFile(path.join(root, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
  return root;
}

it('后台服务把手动请求接到真运行，并保留独立运行记录', async () => {
  const home = await tempHome();
  const pluginCatalogRoot = await automationCatalogRoot();
  const daemon = await startDaemon({
    target: { home, userId: 'local' },
    pluginCatalog: OFFICIAL_PLUGIN_CATALOG,
    pluginCatalogRoot,
    argv: [],
    stderr: { write: () => true },
  });
  try {
    await schedulerRunning(daemon);
    await daemon.host.createWorkspace('w1', 'w1');
    await provisionModel(daemon.host);
    const store = automationStoreFor(daemon.host);
    const taskId = 'manual-wire';
    await store.writeTask({
      taskId,
      name: '手动运行接线',
      enabled: true,
      workspaceId: 'w1',
      prompt: '说一句话',
      approvedMode: 'read-only',
      networkRead: false,
      timeZone: 'UTC',
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    });

    const response = await dispatchControl(daemon.host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'plugin.call',
      params: {
        pluginId: '@topos/plugin-automation',
        method: 'automation.run',
        params: { taskId },
      },
    });
    expect('result' in response, JSON.stringify(response)).toBe(true);
    const records = await store.listRuns(taskId);
    if ('result' in response) {
      expect((response.result as { windowKey: string }).windowKey).toBe(records[0]?.windowKey);
    }
    expect(records[0]?.status).toBe('claimed');
    expect(records[0]?.windowKey.startsWith('manual:')).toBe(true);
    expect(automationSessionIdOfRun(taskId, records[0]!.windowKey)).toContain('auto-manual-');
    expect((await store.readTask(taskId))?.enabled).toBe(true);
  } finally {
    await daemon.stop();
    await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 25 });
    await rm(pluginCatalogRoot, { recursive: true, force: true });
  }
});
